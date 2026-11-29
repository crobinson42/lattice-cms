import type { LatticeMeta } from '@latticecms/core';
import type { JsonSchema } from '@ts-pf/docs';
import type { Catalog, Procedure } from './catalog.js';
import { type Field, fieldsOf, propertiesOf, resolve } from './schema.js';

/**
 * A generated operation. A collection exposes those its app lists (0048), so
 * any may be missing.
 */
type Operation = Exclude<LatticeMeta['operation'], 'list' | 'set' | 'method'>;

/**
 * A `many()` relation: its procedures, and the collection its links point
 * to. One with no `list` is left out: `set` replaces every link, so it needs
 * them all first.
 */
export type Relation = {
  readonly name: string;
  readonly target: string;
  readonly list: Procedure;
  readonly set: Procedure | undefined;
};

/** A method: its name, and its procedure. */
export type Method = { readonly name: string; readonly procedure: Procedure };

/** One collection, from the procedures whose `lattice` meta names it. */
export type Collection = {
  readonly slug: string;
  readonly label: LatticeMeta['label'];
  readonly operations: Partial<Record<Operation, Procedure>>;
  readonly relations: readonly Relation[];
  /** Its methods whose input has a JSON Schema, by name. */
  readonly methods: readonly Method[];
  /** Every procedure of the collection, so a write can refresh them all. */
  readonly procedures: readonly Procedure[];
  /** Its documents' fields, in schema order. Relations are not fields. */
  readonly fields: readonly Field[];
};

/** The document schema of a page's output, `find`'s or `list`'s: the items of its `docs`. */
export function documentOf(page: Procedure | undefined): JsonSchema {
  const output = page?.output;
  if (output === undefined) return {};
  const docs = propertiesOf(output).find(([name]) => name === 'docs');
  return docs === undefined ? {} : resolve(docs[1].items, output);
}

/** Whether a method acts on one document: its input takes an `id`. */
export function isDocumentMethod({ procedure }: Method): boolean {
  return (
    procedure.input !== undefined &&
    propertiesOf(procedure.input).some(([name]) => name === 'id')
  );
}

/**
 * Whether a document's page has anything on it: the document, or something
 * to do to it. A link to a page without either would lead nowhere.
 */
export function hasDocumentPage({ operations, methods }: Collection): boolean {
  return (
    operations.get !== undefined ||
    operations.delete !== undefined ||
    methods.some(isDocumentMethod)
  );
}

/**
 * The catalog's collections, in the order their procedures appear. Each
 * procedure joins the collection its meta names; nothing is read from paths.
 */
export function collectionsOf(catalog: Catalog): Collection[] {
  const grouped = new Map<string, Procedure[]>();
  for (const procedure of catalog.procedures) {
    const { collection } = procedure.lattice;
    grouped.set(collection, [...(grouped.get(collection) ?? []), procedure]);
  }
  return [...grouped.entries()].flatMap(([slug, procedures]) => {
    const [first] = procedures;
    if (first === undefined) return [];
    const operations: Partial<Record<Operation, Procedure>> = {};
    const relations = new Map<
      string,
      Omit<Relation, 'list'> & { readonly list: Procedure | undefined }
    >();
    const methods: Method[] = [];
    for (const procedure of procedures) {
      const meta = procedure.lattice;
      if (meta.operation === 'list' || meta.operation === 'set') {
        const known = relations.get(meta.relation);
        relations.set(meta.relation, {
          name: meta.relation,
          target: meta.target,
          list: meta.operation === 'list' ? procedure : known?.list,
          set: meta.operation === 'set' ? procedure : known?.set,
        });
      } else if (meta.operation === 'method') {
        // Without a JSON Schema, such as for a file, the admin cannot build a
        // form, and a call may need fields it cannot send.
        if (procedure.input !== undefined) {
          methods.push({ name: meta.method, procedure });
        }
      } else {
        operations[meta.operation] = procedure;
      }
    }
    const document =
      operations.find === undefined
        ? (operations.get?.output ?? {})
        : documentOf(operations.find);
    const fields = fieldsOf(document).filter(
      (field) => !relations.has(field.name),
    );
    return [
      {
        slug,
        label: first.lattice.label,
        operations,
        relations: [...relations.values()].flatMap(({ list, ...relation }) =>
          list === undefined ? [] : [{ ...relation, list }],
        ),
        methods,
        procedures,
        fields,
      },
    ];
  });
}

/**
 * The field a document is named by, such as in a link to it: the first
 * required string among `name`, `title`, `label` and `email`, never a
 * maskable one.
 */
export function titleFieldOf(collection: Collection): Field | undefined {
  for (const name of ['name', 'title', 'label', 'email']) {
    const field = collection.fields.find(
      (candidate) => candidate.name === name,
    );
    if (field?.required && field.kind === 'string' && !field.maskable) {
      return field;
    }
  }
  return undefined;
}

const scalars = new Set([
  'string',
  'number',
  'boolean',
  'enum',
  'datetime',
  'ref',
]);

/** The most columns a list shows before `updatedAt`. */
const maxColumns = 6;

/**
 * A list's columns: the title field, then the required scalar fields in
 * schema order, up to six in all, then `updatedAt`. A maskable field counts
 * as required, since only its client schema makes it optional, unless no
 * loaded document carries it: a field rule is per caller, not per document
 * (0031), so the caller may not read it, and the column is left out.
 */
export function columnsOf(
  collection: Collection,
  docs: readonly Record<string, unknown>[],
): Field[] {
  const title = titleFieldOf(collection);
  const rest = collection.fields.filter(
    (field) =>
      field !== title &&
      !field.system &&
      scalars.has(field.kind) &&
      (field.maskable
        ? docs.some((doc) => doc[field.name] !== undefined)
        : field.required),
  );
  const updatedAt = collection.fields.find(
    (field) => field.name === 'updatedAt',
  );
  return [...(title === undefined ? [] : [title]), ...rest]
    .slice(0, maxColumns)
    .concat(updatedAt === undefined ? [] : [updatedAt]);
}
