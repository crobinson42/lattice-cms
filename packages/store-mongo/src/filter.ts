import type { AnyWhere, FieldOps, Order } from '@latticecms/core/store';
import type { Document } from 'mongodb';
import { OwnError } from './errors.js';

/** The Mongo field that holds a Lattice field: `id` is kept in `_id`. */
export function mongoField(field: string): string {
  return field === 'id' ? '_id' : field;
}

/** `text` with every regex metacharacter escaped, so it matches literally. */
export function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&');
}

/**
 * Both filters. Never merged by spreading: two filters can name the same
 * field, and a spread would let one replace the other's condition.
 */
export function and(...filters: readonly (Document | undefined)[]): Document {
  const present = filters.filter(
    (filter): filter is Document =>
      filter !== undefined && Object.keys(filter).length > 0,
  );
  if (present.length === 0) return {};
  if (present.length === 1) return present[0] ?? {};
  return { $and: present };
}

/** Matches no document. Mongo rejects an empty `$or`; the matcher finds nothing. */
const nothing: Document = { $expr: false };

/** The Mongo conditions of one field's operators, each as `[operator, value]`. */
function conditions(ops: FieldOps): [string, unknown][] {
  const out: [string, unknown][] = [];
  for (const [op, value] of Object.entries(ops)) {
    switch (op) {
      case 'eq':
      case 'ne':
      case 'gt':
      case 'gte':
      case 'lt':
      case 'lte':
        out.push([`$${op}`, value]);
        break;
      case 'in':
      case 'nin':
        // A copy, as a call in a transaction may wait before it is sent.
        out.push([`$${op}`, Array.isArray(value) ? [...value] : value]);
        break;
      case 'contains':
        // Case-insensitive and literal, never a pattern. A regex matches
        // strings only, as `contains` does.
        out.push(['$regex', escapeRegex(String(value))], ['$options', 'i']);
        break;
      case 'has':
        // On an array field, Mongo's equality matches any element.
        out.push(['$eq', value]);
        break;
      case 'nhas':
        // `$ne` on an array field matches when no element is equal, and
        // matches a missing or null array, as Lattice's `nhas` does.
        out.push(['$ne', value]);
        break;
      case 'exists':
        // Lattice's exists asks whether a field has a value, so null does
        // not exist. Mongo's $exists would count null as present.
        out.push(value === true ? ['$ne', null] : ['$eq', null]);
        break;
      default:
        throw new OwnError(`MongoStore: unknown operator "${op}"`);
    }
  }
  return out;
}

/**
 * The filter for one field. Its operators share one object, unless two map
 * to the same Mongo operator (`ne` or `nhas` with `exists: true`, `has` with
 * `exists: false`), when each gets its own clause.
 */
function fieldFilter(field: string, ops: FieldOps): Document {
  const operands =
    typeof ops === 'object' && ops !== null ? Object.values(ops) : [];
  if (operands.length === 0 || operands.includes(undefined)) {
    // Mongo would read `{ field: {} }` as equality with an empty object, and
    // a dropped operand would widen the filter (0059).
    throw new OwnError(
      `Lattice: Where field "${field}" needs each operator to have a value, and at least one operator`,
    );
  }
  const name = mongoField(field);
  const pairs = conditions(ops);
  const operators = pairs.map(([op]) => op);
  if (new Set(operators).size === operators.length) {
    return { [name]: Object.fromEntries(pairs) };
  }
  return and(
    ...pairs
      .filter(([op]) => op !== '$options')
      .map(([op, value]) =>
        op === '$regex'
          ? { [name]: { $regex: value, $options: 'i' } }
          : { [name]: { [op]: value } },
      ),
  );
}

function isClauses(
  condition: FieldOps | readonly AnyWhere[],
): condition is readonly AnyWhere[] {
  return Array.isArray(condition);
}

/**
 * A parsed `Where` as a Mongo filter, one to one: the matcher already
 * follows Mongo's null and missing rules. Fields become one object, which
 * Mongo ANDs; `and` and `or` become `$and` and `$or`.
 */
export function toFilter(where: AnyWhere | undefined): Document {
  if (where === undefined) return {};
  const fields: Document[] = [];
  const clauses: Document[] = [];
  for (const [field, condition] of Object.entries(where)) {
    if (condition === undefined) continue;
    if (!isClauses(condition)) {
      fields.push(fieldFilter(field, condition));
    } else if (field === 'and') {
      clauses.push(...condition.map(toFilter));
    } else {
      clauses.push(
        condition.length === 0 ? nothing : { $or: condition.map(toFilter) },
      );
    }
  }
  // Each field is named once, so field filters without `$and` merge.
  const simple = fields.filter((filter) => !('$and' in filter));
  const nested = fields.filter((filter) => '$and' in filter);
  return and(Object.assign({}, ...simple), ...nested, ...clauses);
}

/** A Lattice order as a Mongo sort spec, in key order. */
export function toSort(order: Order): [string, 1 | -1][] {
  return order.map(({ field, direction }) => [mongoField(field), direction]);
}
