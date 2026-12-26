/**
 * Apply a list of edits to one document. Every operation is a `SceneEditor`
 * call; this file only maps JSON onto those calls. All or nothing: a refused
 * operation leaves the file untouched.
 */
import { randomUUID } from 'node:crypto';
import type { SignalBinding } from '@holodeck/sdk';
import { createIsoDocument, SceneEditor, type ConnectEnd, type DocumentStore, type IsoDoc } from './documents';

type Point = { x: number; y: number };

export type EditOperation =
  | { op: 'add'; part: string; at?: Point; to?: Point }
  | { op: 'move'; id: string; to: Point; detach?: boolean }
  | { op: 'rotate'; id: string; degrees: number }
  | { op: 'params'; id: string; params: Record<string, unknown> }
  | { op: 'fields'; id: string; fields: Record<string, unknown> }
  | { op: 'connect'; from: ConnectEnd; to: ConnectEnd }
  | { op: 'remove'; ids: string[] }
  | { op: 'bind'; id: string; param: string; binding: SignalBinding | null };

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isPoint = (v: unknown) => isRecord(v) && Number.isFinite(v.x) && Number.isFinite(v.y);
const isEnd = (v: unknown) => isPoint(v) || (isRecord(v) && typeof v.id === 'string' && typeof v.port === 'string');
const isString = (v: unknown) => typeof v === 'string';
const optional = (check: (v: unknown) => boolean) => (v: unknown) => v === undefined || check(v);

const SHAPES: Record<EditOperation['op'], Record<string, (v: unknown) => boolean>> = {
  add: { part: isString, at: optional(isPoint), to: optional(isPoint) },
  move: { id: isString, to: isPoint, detach: optional((v) => typeof v === 'boolean') },
  rotate: { id: isString, degrees: (v) => typeof v === 'number' },
  params: { id: isString, params: isRecord },
  fields: { id: isString, fields: isRecord },
  connect: { from: isEnd, to: isEnd },
  remove: { ids: (v) => Array.isArray(v) && v.length > 0 && v.every(isString) },
  bind: { id: isString, param: isString, binding: (v) => v === null || isRecord(v) },
};

export function parseOperations(value: unknown): EditOperation[] {
  if (!Array.isArray(value) || value.length === 0) throw new Error('operations: a non-empty JSON array');
  return value.map((item, index) => {
    const op = isRecord(item) ? item.op : undefined;
    if (typeof op !== 'string' || !Object.hasOwn(SHAPES, op)) {
      throw new Error(`operations[${index}].op: one of ${Object.keys(SHAPES).join(', ')}`);
    }
    const shape = SHAPES[op as EditOperation['op']];
    const record = item as Record<string, unknown>;
    const bad = [
      ...Object.keys(shape).filter((key) => !shape[key]!(record[key])),
      ...Object.keys(record).filter((key) => key !== 'op' && !Object.hasOwn(shape, key)),
    ];
    if (bad.length) throw new Error(`operations[${index}] (${op}): missing, invalid or unknown: ${bad.join(', ')}`);
    return item as EditOperation;
  });
}

function apply(editor: SceneEditor, operation: EditOperation): string[] {
  switch (operation.op) {
    case 'add':
      return editor.add(operation.part, operation.at, operation.to);
    case 'move':
      editor.move(operation.id, operation.to, operation.detach);
      return [];
    case 'rotate':
      editor.rotate(operation.id, operation.degrees);
      return [];
    case 'params':
      editor.setParams(operation.id, operation.params);
      return [];
    case 'fields':
      editor.setFields(operation.id, operation.fields);
      return [];
    case 'connect':
      return editor.connect(operation.from, operation.to).added;
    case 'remove':
      editor.remove(operation.ids);
      return [];
    case 'bind':
      editor.bind(operation.id, operation.param, operation.binding);
      return [];
  }
}

export interface EditSummary {
  path: string;
  added: string[];
  notices: string[];
  objects: number;
}

/** `create`: start from an empty document; the file must not exist yet. */
export async function editDocument(store: DocumentStore, path: string, operations: EditOperation[], create = false): Promise<EditSummary> {
  return store.workspace.exclusive(path, async () => {
    const loaded = create ? undefined : await store.load(path);
    const doc: IsoDoc = loaded?.document ?? createIsoDocument(undefined, randomUUID());
    const editor = new SceneEditor(doc.body, store.host.registry);
    const added = operations.flatMap((operation) => apply(editor, operation));
    if (!editor.changed && !create) throw new Error('nothing changed');
    const saved = await store.save(path, { ...doc, body: editor.scene }, loaded?.etag ?? null);
    return { path: saved.path, added, notices: [...editor.notices], objects: saved.document.body.objects.length };
  });
}
