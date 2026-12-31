/** Native AppState access epoch. Shared by the native bridge and provider events. */
export class ForegroundAccess {
  private foreground: boolean;
  private epoch = 0;
  constructor(initial: string | null) { this.foreground = initial === 'active'; }
  fence() {
    const epoch = this.epoch;

    return () => this.foreground && epoch === this.epoch;
  }
  observe(appState: { addEventListener(event: 'change', listener: (state: string) => void): { remove(): void } }, flush: () => void, resume?: () => void) {
    const subscription = appState.addEventListener('change', state => {
      this.foreground = state === 'active'; this.epoch++;

      if (!this.foreground) flush(); else resume?.();
    });

    if (!this.foreground) flush();

    return () => subscription.remove();
  }
}
export const lifecycleUnavailable = () => Object.assign(Error('Unlock and return to Alohak v3 before continuing'), { lifecycleUnavailable: true });
