import {
  Chart,
  ChartArea,
  ChartAxis,
  ChartBar,
  ChartGroup,
  ChartScatter,
  ChartThemeColor,
  ChartTooltip,
  ChartVoronoiContainer,
} from '@patternfly/react-charts/victory';
import { Button } from '@patternfly/react-core';
import { Table, Tbody, Td, Th, Thead, Tr } from '@patternfly/react-table';
import { useEffect, useRef, useState, type ReactNode } from 'react';

/**
 * PatternFly (Victory) charts, themed via patternfly-charts.css tokens so they follow
 * light/dark. Single-series data marks use the validated --fx-series teal token.
 */

const SERIES = 'var(--fx-series)';
const DANGER = 'var(--fx-remove)';

/** Observe an element's inline size; Victory charts need explicit pixel widths. */
export function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setW(Math.floor(e.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

/** Chart with a "View as table" alternative (charts are not keyboard-navigable; the table is). */
function WithTable({ table, children }: { table: { head: string[]; rows: (string | number)[][] }; children: ReactNode }) {
  const [asTable, setAsTable] = useState(false);
  return (
    <div>
      <div className="fx-row" style={{ justifyContent: 'flex-end' }}>
        <Button variant="link" isInline onClick={() => setAsTable((t) => !t)}>
          {asTable ? 'View as chart' : 'View as table'}
        </Button>
      </div>
      {asTable ? (
        <Table variant="compact" aria-label="Chart data">
          <Thead>
            <Tr>{table.head.map((h) => <Th key={h}>{h}</Th>)}</Tr>
          </Thead>
          <Tbody>
            {table.rows.map((r, i) => (
              <Tr key={i}>{r.map((c, j) => <Td key={j} dataLabel={table.head[j]} className={typeof c === 'number' ? 'fx-num' : undefined}>{c}</Td>)}</Tr>
            ))}
          </Tbody>
        </Table>
      ) : (
        children
      )}
    </div>
  );
}

export interface ColumnDatum {
  key: string;
  label: string;
  value: number;
  flag?: boolean;
  tip: string;
  onClick?: () => void;
}

/** Single-series column chart (no legend — the card title names the series). */
export function ColumnChart({ data, height = 200, ariaLabel, valueLabel = 'Value' }: { data: ColumnDatum[]; height?: number; ariaLabel: string; valueLabel?: string }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const points = data.map((d, i) => ({ x: i + 1, y: d.value, name: d.label, tip: d.tip, flag: d.flag }));
  const band = width > 0 && data.length ? (width - 80) / data.length : 24;
  const barWidth = Math.max(2, Math.min(24, band - 2));
  const max = Math.max(1, ...data.map((d) => d.value));
  const flagged = points.filter((p) => p.flag).map((p) => ({ ...p, y: 0 }));

  return (
    <WithTable table={{ head: ['Run', valueLabel, 'Failed'], rows: data.map((d) => [d.label, d.value, d.flag ? 'yes' : '']) }}>
      <div ref={ref}>
        {width > 0 && (
          <Chart
            ariaTitle={ariaLabel}
            ariaDesc={`${data.length} runs; latest ${data.at(-1)?.value ?? 0}`}
            width={width}
            height={height}
            padding={{ top: 24, bottom: 36, left: 48, right: 16 }}
            domain={{ y: [0, max] }}
            domainPadding={{ x: barWidth }}
            themeColor={ChartThemeColor.teal}
          >
            <ChartAxis tickFormat={() => ''} style={{ ticks: { stroke: 'transparent' } }} />
            <ChartAxis dependentAxis showGrid tickFormat={(t: number) => (Number.isInteger(t) ? t : '')} />
            <ChartBar
              data={points}
              barWidth={barWidth}
              cornerRadius={{ top: 4 }}
              style={{ data: { fill: SERIES, cursor: 'pointer' } }}
              labels={({ datum }: { datum: { tip: string } }) => datum.tip}
              labelComponent={<ChartTooltip constrainToVisibleArea />}
              events={[
                {
                  target: 'data',
                  eventHandlers: {
                    onClick: (_e: unknown, props: { index: number }) => {
                      data[props.index]?.onClick?.();
                      return [];
                    },
                  },
                },
              ]}
            />
            {flagged.length > 0 && (
              <ChartScatter
                data={flagged}
                size={6}
                symbol="triangleUp"
                style={{ data: { fill: DANGER, stroke: 'var(--pf-t--global--background--color--primary--default)', strokeWidth: 2 } }}
                labels={({ datum }: { datum: { tip: string } }) => datum.tip}
                labelComponent={<ChartTooltip constrainToVisibleArea />}
              />
            )}
          </Chart>
        )}
      </div>
    </WithTable>
  );
}

export interface SeriesPoint {
  ts: string;
  value: number;
}

/** PatternFly sparkline: area + line with a voronoi tooltip. */
export function Sparkline({
  points,
  height = 56,
  format = (v: number) => v.toFixed(2),
  ariaLabel,
  domain,
}: {
  points: SeriesPoint[];
  height?: number;
  format?: (v: number) => string;
  ariaLabel: string;
  domain?: [number, number];
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  if (!points.length) return <div ref={ref} className="fx-subtle">No data</div>;
  const data = points.map((p, i) => ({ x: i, y: p.value, ts: p.ts }));
  return (
    <div ref={ref}>
      {width > 0 && (
        <ChartGroup
          ariaTitle={ariaLabel}
          ariaDesc={`Latest ${format(points.at(-1)!.value)} across ${points.length} samples`}
          width={width}
          height={height}
          padding={{ top: 6, bottom: 2, left: 0, right: 0 }}
          domain={domain ? { y: domain } : undefined}
          themeColor={ChartThemeColor.teal}
          containerComponent={
            <ChartVoronoiContainer
              labels={({ datum }: { datum: { y: number; ts: string } }) => `${format(datum.y)}\n${new Date(datum.ts).toLocaleString()}`}
              constrainToVisibleArea
            />
          }
        >
          <ChartArea
            data={data}
            interpolation="monotoneX"
            style={{ data: { fill: 'var(--fx-series-wash)', stroke: SERIES, strokeWidth: 2 } }}
          />
        </ChartGroup>
      )}
    </div>
  );
}

/** Horizontal single-series bars with the value at the tip. */
export function BarList({ rows, ariaLabel, valueLabel = 'Count' }: { rows: { key: string; label: string; value: number }[]; ariaLabel: string; valueLabel?: string }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const rowH = 36;
  const height = Math.max(80, rows.length * rowH + 40);
  const data = rows.toReversed().map((r) => ({ x: r.label, y: r.value }));
  const labelW = Math.min(140, Math.max(70, ...rows.map((r) => r.label.length * 7.5)));
  return (
    <WithTable table={{ head: ['Category', valueLabel], rows: rows.map((r) => [r.label, r.value]) }}>
      <div ref={ref}>
        {width > 0 && (
          <Chart
            ariaTitle={ariaLabel}
            horizontal
            width={width}
            height={height}
            padding={{ top: 8, bottom: 32, left: labelW, right: 40 }}
            domainPadding={{ x: rowH / 2 }}
            themeColor={ChartThemeColor.teal}
          >
            <ChartAxis />
            <ChartAxis dependentAxis showGrid tickFormat={(t: number) => (Number.isInteger(t) ? t.toLocaleString() : '')} />
            <ChartBar
              data={data}
              barWidth={14}
              cornerRadius={{ top: 4 }}
              style={{ data: { fill: SERIES }, labels: { fill: 'var(--pf-t--global--text--color--regular)' } }}
              labels={({ datum }: { datum: { y: number } }) => datum.y.toLocaleString()}
            />
          </Chart>
        )}
      </div>
    </WithTable>
  );
}
