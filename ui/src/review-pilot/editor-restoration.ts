/** Editor-local fence: host permission is asynchronous, never an edit lock.
 * Rollback is legal only for this still-current transaction, not newer input. */
export class EditorRestoration {
  private edit = 0;
  private operation = 0;
  edited() { this.edit++; }
  invalidate() { this.operation++; }
  checkpoint() {
    const operation = this.operation, edit = this.edit;

    return () => operation === this.operation && edit === this.edit;
  }
  begin() {
    const operation = ++this.operation, edit = this.edit;
    const current = () => operation === this.operation && edit === this.edit;

    return { current, guard() { if (!current()) throw Error('Editor changed while restoration was awaiting permission'); } };
  }
}
