import type { PilotDraft } from '../../../src/pilot-scene';

type ExcalidrawElement = PilotDraft['elements'][number];
type BinaryFiles = PilotDraft['files'];

const snapshot = <T>(value: T): T => JSON.parse(JSON.stringify(value));
// Object property order is not scene content. Array order and null/missing are.
const key = (value: unknown): string => JSON.stringify(value, (_name, item: unknown) =>
  item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item);

/** One renderer generation's representation boundary, NOT a stored-schema migration.
 * `rendered` is the pinned public restoreElements(..., {repairBindings:true})
 * result, matching initialData restoration. Only an untouched whole element may
 * retain its authoritative representation. Any subsequent difference (including
 * version, binding, source, deletion or geometry) retires that exception forever.
 * Thus Undo cannot resurrect an obsolete authoritative value after a real edit.
 */
export class RendererBaseline {
  private elements = new Map<string, { original: ExcalidrawElement; rendered: string }>();
  private files = new Map<string, { original: BinaryFiles[string]; rendered: string }>();

  constructor(authoritative: PilotDraft, rendered: readonly ExcalidrawElement[]) {
    // A renderer that cannot represent the same membership/order is not a harmless
    // normalization. Fail explicitly rather than silently keep invisible content.
    if (key(authoritative.elements.map(element => element.id)) !== key(rendered.map(element => element.id))) {
      throw Error('Renderer cannot represent the complete authoritative scene');
    }

    authoritative.elements.forEach((element, index) => {
      const output = rendered[index];
      // Only demonstrated representation-only restoration is accepted: empty
      // bindings and an assigned fractional order index. Geometry, text, source,
      // live bindings, deletion, etc. must not be silently repaired underneath
      // authoritative storage/authorization. Unknown repairs fail closed.
      const permitted = { ...element };

      if (element.boundElements === null && output.boundElements?.length === 0) permitted.boundElements = [];

      // restoreElements synchronizes invalid indices even when non-null. The
      // exact ID order was checked above, so this cannot hide a reorder.
      permitted.index = output.index;

      if (element.index !== output.index) {
        // syncInvalidIndices uses mutateElement, which bumps these bookkeeping
        // fields randomly. Feed the computed baseline into initialData so the
        // renderer's second restoration is idempotent, not another random bump.
        permitted.version = output.version;
        permitted.versionNonce = output.versionNonce;
        permitted.updated = output.updated;
      }

      if (key(permitted) !== key(output)) {
        const fields = [...new Set([...Object.keys(permitted), ...Object.keys(output)])].filter(field => key((permitted as Record<string, unknown>)[field]) !== key((output as Record<string, unknown>)[field]));

        throw Error(`Renderer changes authoritative content for ${element.id} (${fields.join(', ')})`);
      }

      this.elements.set(element.id, { original: snapshot(element), rendered: key(output) });
    });
    Object.entries(authoritative.files).forEach(([id, file]) => this.files.set(id, { original: snapshot(file), rendered: key(file) }));
  }

  reconcile(elements: readonly ExcalidrawElement[], files: BinaryFiles) {
    const present = new Set(elements.map(element => element.id));

    for (const id of this.elements.keys()) if (!present.has(id)) this.elements.delete(id);
    const reconciled = elements.map(element => {
      const baseline = this.elements.get(element.id);

      if (baseline && key(element) === baseline.rendered) return snapshot(baseline.original);

      this.elements.delete(element.id);

      return snapshot(element);
    });

    for (const id of this.files.keys()) if (!(id in files)) this.files.delete(id);
    const reconciledFiles: BinaryFiles = {};

    for (const [id, file] of Object.entries(files)) {
      const baseline = this.files.get(id);

      if (baseline && key(file) === baseline.rendered) reconciledFiles[id] = snapshot(baseline.original);
      else { this.files.delete(id); reconciledFiles[id] = snapshot(file); }
    }

    return { elements: reconciled, files: reconciledFiles };
  }
}
