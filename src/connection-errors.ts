/** Browser-safe error identity shared by brokers and wire serializers. */
export class ConnectionError extends Error { override name = 'ConnectionError'; }

/** Only a deliberate broker error may assert conditional-write certainty. */
export class S3ConditionalError extends ConnectionError {
  constructor(public readonly outcome: 'conflict' | 'denied' | 'uncertain', message: string) { super(message); }
}
