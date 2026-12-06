import { clientTelemetry } from '../../src/client-telemetry';

// Next runs this entry before hydration and before feature/runtime initialization.
clientTelemetry(process.env.NEXT_PUBLIC_APP_VERSION).bootstrap();
