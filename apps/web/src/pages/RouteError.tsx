import { Button, EmptyState, EmptyStateActions, EmptyStateBody, EmptyStateFooter, PageSection } from '@patternfly/react-core';
import { CircleAlert } from 'lucide-react';
import { isRouteErrorResponse, Link, useRouteError } from 'react-router';

export function RouteError() {
  const err = useRouteError();
  const msg = isRouteErrorResponse(err) ? `${err.status} ${err.statusText}` : (err as Error)?.message ?? 'Unknown error';
  return (
    <PageSection>
      <EmptyState titleText="Something went wrong" headingLevel="h1" icon={() => <CircleAlert aria-hidden />}>
        <EmptyStateBody>{msg}</EmptyStateBody>
        <EmptyStateFooter>
          <EmptyStateActions>
            <Button component={(p: object) => <Link to="/" {...p} />}>Back to dashboard</Button>
          </EmptyStateActions>
        </EmptyStateFooter>
      </EmptyState>
    </PageSection>
  );
}
