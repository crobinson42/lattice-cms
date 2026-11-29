import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { adminApp } from './test/app.js';
import { firstCells, open, seeded } from './test/screen.js';

// Collections that list their operations (0048): a page offers only what
// its collection exposes, and nothing links to a page with nothing on it.

afterEach(cleanup);

/** An app with a receipt that refers to a tag and a file. */
async function withReceipt() {
  const app = adminApp();
  const { tags, files, receipts } = app.repos;
  const tag = await tags.insert({ name: 'Travel' }, app.scope.tags);
  const file = await files.insert({ name: 'scan.pdf' }, app.scope.files);
  const receipt = await receipts.insert(
    { name: 'Taxi', tagId: tag.id, fileId: file.id },
    app.scope.receipts,
  );
  return { app, tag, file, receipt };
}

describe('without find', () => {
  it('says the collection cannot be listed, and still offers create', async () => {
    const app = adminApp();
    open('/admin/receipts', app.fetch);
    expect(
      await screen.findByText('Receipts cannot be listed here.'),
    ).toBeTruthy();
    expect(screen.queryByText('Not found')).toBeNull();
    expect(screen.queryByLabelText('Filter by')).toBeNull();
    expect(screen.queryByRole('navigation', { name: 'Pages' })).toBeNull();

    fireEvent.click(screen.getByRole('link', { name: 'New receipt' }));
    fireEvent.change(await screen.findByLabelText('Name'), {
      target: { value: 'Hotel' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create receipt' }));
    expect(await screen.findByRole('heading', { name: 'Hotel' })).toBeTruthy();
  });

  it('shows a document by get’s fields, and no edit without update', async () => {
    const { app, file, receipt } = await withReceipt();
    open(`/admin/receipts/${receipt.id}`, app.fetch);
    expect(await screen.findByRole('heading', { name: 'Taxi' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Delete' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Edit' })).toBeNull();

    // A tag has no page. A file's page has its method.
    expect(screen.getByText('Travel').closest('a')).toBeNull();
    const links = screen
      .getAllByRole('link')
      .map((link) => link.getAttribute('href'));
    expect(links).toContain(`/admin/files/${file.id}`);
  });

  it('picks a ref to it by a plain id', async () => {
    const { app, receipt } = await withReceipt();
    open('/admin/entries/new', app.fetch);
    fireEvent.change(await screen.findByLabelText('Name'), {
      target: { value: 'March' },
    });
    fireEvent.change(screen.getByLabelText(/^Receipt id/), {
      target: { value: receipt.id },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create entry' }));
    await waitFor(() =>
      expect(app.sentTo('/rpc/entries/create')).toEqual([
        { name: 'March', receiptId: receipt.id },
      ]),
    );
  });

  it('explains REFERENCED without a link to its list', async () => {
    const { app, cara } = await seeded();
    const lonely = await app.repos.companies.insert(
      { name: 'Lonely' },
      app.scope.companies,
    );
    const dan = await app.repos.contacts.insert(
      { name: 'Dan', email: 'dan@acme.test', companyId: cara.companyId },
      app.scope.contacts,
    );
    const receipt = await app.repos.receipts.insert(
      { name: 'Taxi', companyId: lonely.id },
      app.scope.receipts,
    );
    await app.repos.receipt_contacts.insert(
      { receiptsId: receipt.id, contactsId: dan.id },
      app.scope.receiptContacts,
    );
    for (const [path, text] of [
      [
        `companies/${lonely.id}`,
        'Receipts still refer to this company (Company id).',
      ],
      [`contacts/${dan.id}`, 'Receipts still list this contact (Contacts).'],
    ] as const) {
      open(`/admin/${path}`, app.fetch);
      fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
      const dialog = await screen.findByRole('alertdialog');
      fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
      expect((await screen.findByText(text)).closest('a')).toBeNull();
      cleanup();
    }
  });
});

it('says what was deleted when there is no list to show', async () => {
  const { app, receipt } = await withReceipt();
  open(`/admin/receipts/${receipt.id}`, app.fetch);
  fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
  const dialog = await screen.findByRole('alertdialog');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
  expect(await screen.findByText('Receipt deleted.')).toBeTruthy();
  expect(screen.queryByText('Not found')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
  // A focus, past SWR's throttle, does not fetch the deleted document.
  const calls = app.sentTo('/rpc/receipts/get').length;
  const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000);
  window.dispatchEvent(new Event('focus'));
  await new Promise((done) => setTimeout(done, 50));
  later.mockRestore();
  expect(app.sentTo('/rpc/receipts/get')).toHaveLength(calls);
  expect(
    await app.repos.receipts.get(receipt.id, app.scope.receipts),
  ).toBeNull();
});

it('says what was created when there is nothing to open', async () => {
  const app = adminApp();
  open('/admin/logs/new', app.fetch);
  fireEvent.change(await screen.findByLabelText('Name'), {
    target: { value: 'Started' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Create log' }));
  expect(await screen.findByText('Log created.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Create log' })).toBeNull();
  const page = await app.repos.logs.find({}, app.scope.logs);
  expect(screen.getByText(`Its id is ${page.docs[0]?.id}.`)).toBeTruthy();
});

it('names the relation of a parent that is not in the catalog', async () => {
  const { app, cara } = await seeded();
  const owner = await app.repos.owners.insert(
    { name: 'Ann' },
    app.scope.owners,
  );
  const contact = await app.repos.contacts.insert(
    { name: 'Dan', email: 'dan@acme.test', companyId: cara.companyId },
    app.scope.contacts,
  );
  await app.repos.owner_contacts.insert(
    { ownersId: owner.id, contactsId: contact.id },
    app.scope.ownerContacts,
  );
  open(`/admin/contacts/${contact.id}`, app.fetch);
  fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
  const dialog = await screen.findByRole('alertdialog');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
  expect(
    await screen.findByText('owners still list this contact (Contacts).'),
  ).toBeTruthy();
});

describe('without get', () => {
  it('shows the document a method returns, as no page refreshes it', async () => {
    const { app, file } = await withReceipt();
    open(`/admin/files/${file.id}`, app.fetch);
    fireEvent.click(await screen.findByRole('button', { name: 'Rename' }));
    expect(await screen.findByText('renamed.pdf')).toBeTruthy();
  });

  it('offers the methods on a document’s page, and says it cannot be shown', async () => {
    const { app, file } = await withReceipt();
    open(`/admin/files/${file.id}`, app.fetch);
    expect(await screen.findByText('Files cannot be shown here.')).toBeTruthy();
    expect(screen.queryByText('Not found')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    await waitFor(() =>
      expect(app.sentTo('/rpc/files/open')).toEqual([{ id: file.id }]),
    );
  });

  it('lists documents without links to a page with nothing on it', async () => {
    const { app } = await withReceipt();
    open('/admin/tags', app.fetch);
    await waitFor(() => expect(firstCells()).toEqual(['Travel']));
    expect(screen.queryByRole('link', { name: 'Travel' })).toBeNull();
  });

  it('goes to the list after a create, and cannot edit', async () => {
    const app = adminApp();
    open('/admin/entries/new', app.fetch);
    fireEvent.change(await screen.findByLabelText('Name'), {
      target: { value: 'March' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create entry' }));
    await waitFor(() => expect(firstCells()).toEqual(['March']));
    expect(window.location.pathname).toBe('/admin/entries');
    cleanup();

    open('/admin/entries/any/edit', app.fetch);
    expect(
      await screen.findByText('Entries cannot be edited here.'),
    ).toBeTruthy();
  });
});

describe('a method whose input has no JSON Schema', () => {
  it('has no action: the admin cannot build its form', async () => {
    const { app } = await withReceipt();
    open('/admin/files', app.fetch);
    await screen.findByText('Files cannot be listed here.');
    expect(screen.queryByRole('button', { name: 'Upload' })).toBeNull();
  });
});

describe('relations', () => {
  it('has no tab for a relation it cannot list, and no editor without set', async () => {
    const { app, receipt } = await withReceipt();
    open('/admin/entries/any', app.fetch);
    await screen.findByText('Entries cannot be shown here.');
    expect(screen.queryByRole('link', { name: 'Tags' })).toBeNull();
    cleanup();

    open('/admin/entries/any/relations/tags', app.fetch);
    expect(await screen.findByText('No relation "tags".')).toBeTruthy();
    cleanup();

    open(`/admin/receipts/${receipt.id}/relations/contacts`, app.fetch);
    expect(await screen.findByText('0 links')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Edit links' })).toBeNull();
  });
});
