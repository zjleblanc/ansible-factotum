import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';

interface Pending {
  oid: string;
  resolve: (buf: Buffer | null) => void;
  reject: (err: Error) => void;
}

/**
 * Long-lived `git cat-file --batch` reader. Requests are pipelined; responses
 * arrive in order. In a partial clone, missing blobs are lazily fetched by git.
 */
export class CatFile {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private queue: Pending[] = [];
  private buf: Buffer = Buffer.alloc(0);

  constructor(
    private readonly cwd: string,
    private readonly config: Record<string, string> = {},
  ) {}

  private start(): ChildProcessWithoutNullStreams {
    if (this.proc) return this.proc;
    const c = Object.entries(this.config).flatMap(([k, v]) => ['-c', `${k}=${v}`]);
    const p = spawn('git', [...c, 'cat-file', '--batch'], {
      cwd: this.cwd,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    });
    p.stdout.on('data', (chunk: Buffer) => {
      this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
      this.drain();
    });
    p.stderr.on('data', () => {
      /* lazy-fetch progress noise */
    });
    p.on('close', () => {
      const err = new Error('git cat-file exited');
      for (const q of this.queue.splice(0)) q.reject(err);
      this.proc = null;
      this.buf = Buffer.alloc(0);
    });
    this.proc = p;
    return p;
  }

  private drain(): void {
    while (this.queue.length) {
      const nl = this.buf.indexOf(0x0a);
      if (nl < 0) return;
      const header = this.buf.subarray(0, nl).toString('utf8');
      const head = this.queue[0];
      if (header.endsWith(' missing') || header.endsWith(' ambiguous')) {
        this.buf = this.buf.subarray(nl + 1);
        this.queue.shift();
        head.resolve(null);
        continue;
      }
      const size = Number(header.split(' ')[2]);
      const end = nl + 1 + size;
      if (this.buf.length < end + 1) return; // wait for body + trailing LF
      const body = Buffer.from(this.buf.subarray(nl + 1, end));
      this.buf = this.buf.subarray(end + 1);
      this.queue.shift();
      head.resolve(body);
    }
  }

  read(oid: string): Promise<Buffer | null> {
    const p = this.start();
    return new Promise((resolve, reject) => {
      this.queue.push({ oid, resolve, reject });
      p.stdin.write(`${oid}\n`);
    });
  }

  async readText(oid: string): Promise<string | null> {
    const b = await this.read(oid);
    return b ? b.toString('utf8') : null;
  }

  close(): void {
    this.proc?.stdin.end();
    this.proc = null;
  }
}
