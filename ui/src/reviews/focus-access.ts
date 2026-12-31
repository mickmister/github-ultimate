/** One synchronous generation guards retained-stack request and member reads. */
export class ReviewFocusAccess {
  private generation = 0;
  private active = false;
  focus() { this.active = true; this.generation++; }
  invalidate() { this.active = false; this.generation++; }
  checkpoint() {
    const generation = this.generation;

    return () => this.active && generation === this.generation;
  }
}
