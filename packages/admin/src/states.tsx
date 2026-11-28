import { Alert, AlertDescription, AlertTitle } from '@shadalaya/react/alert';
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from '@shadalaya/react/empty';
import { Skeleton } from '@shadalaya/react/skeleton';
import type { ReactNode } from 'react';

/** Rows still loading. */
export function Loading() {
  return (
    <div className="flex flex-col gap-2" role="status" aria-label="Loading">
      <Skeleton className="h-8 w-full" />
      <Skeleton className="h-8 w-full" />
      <Skeleton className="h-8 w-2/3" />
    </div>
  );
}

/** Something that went wrong, as a title, a message, and any detail. */
export function ErrorAlert({
  title,
  message,
  children,
}: {
  readonly title: string;
  readonly message: string;
  readonly children?: ReactNode;
}) {
  return (
    <Alert variant="destructive" role="alert">
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>
        {message}
        {children}
      </AlertDescription>
    </Alert>
  );
}

/** A page or document that is not there. */
export function NotFound({ what }: { readonly what: string }) {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyTitle>Not found</EmptyTitle>
        <EmptyDescription>{what}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

/** What a page cannot show, when its collection does not expose it. */
export function NotShown({ what }: { readonly what: string }) {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyDescription>{what}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

/** A write that succeeded, when there is no page to open after it. */
export function Done({
  title,
  detail,
}: {
  readonly title: string;
  readonly detail?: string | undefined;
}) {
  return (
    <Alert role="status">
      <AlertTitle>{title}</AlertTitle>
      {detail === undefined ? null : (
        <AlertDescription>{detail}</AlertDescription>
      )}
    </Alert>
  );
}

/** A list with no documents. */
export function NoDocuments({ plural }: { readonly plural: string }) {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyTitle>No {plural}</EmptyTitle>
        <EmptyDescription>
          Nothing matches, or nothing is here yet.
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}
