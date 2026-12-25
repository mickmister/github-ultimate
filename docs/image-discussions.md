# Image discussions — current mounted-board milestone

The review pilot board supports explicit PNG original and source-local crop discussion. Select an image, optionally with an aligned rectangle, then **Add selection to discussion**. This only edits the ordered unsent draft. Choose a new or existing conversation, enter a comment, and explicitly Send. Removing draft entries does not send. Session Stop remains independent; ordinary unsent conversation text is preserved.

## Explicit setup

Select an authorized readable/uploadable R2/S3 storage profile and an inference connection explicitly advertising image input with `http-stream-v1`. Configure the host's scoped discussion/image capabilities; old hosts fail closed. No profiles are provisioned automatically. Conditional board-document heads additionally require overwrite permission and conditional-outcome capabilities as described in [the storage foundation](discussion-storage-foundation.md).

## Source and history policy

Originals are immutable uploaded objects, not copies embedded in checkpoints. PNG crops use captured original-local coordinates; animated/oriented PNG is rejected. JPEG/WebP crop qualification is pending. Image content identities are deterministic SHA-256 identities of serialized MIME/data URL content, independent of movement, scale, rotation or display crop. Changed bytes, deletion, source loss or closed authority revoke access. No substitution with latest pixels occurs.

Each conversation retains its explicitly admitted exact context identities separately from the current tool-index ordering. Successive admissions retain authorized historical originals/crops, including fresh region IDs; new tools index only the latest draft. Checkpoints persist bounded reference-only admission history, never permanent image blocks. Each request revalidates current authority and reads exact sources, including restored history. Arbitrary reference text does not grant authority. At 100 distinct admitted contexts, a further admission is explicitly rejected before effects rather than silently dropping old history. Full serialized request/history byte guards remain enforced before inference.

## Current limits

Historically, the mounted-board milestone required the exact board to remain mounted/open and did not deliver full scene restoration, cross-mount authority reconstruction, a native drawer or contextual transcript. The original storage foundation alone did not serialize a complete scene or draft. The controlled source now implements these portable-board and native-presentation mechanisms; see [portable discussion boards](portable-discussion-boards.md) for current behavior, reauthorization requirements and remaining acceptance limits. This is not deployed or installed-device acceptance. Local controlled production-browser tests exercise real components/SDK with fixture storage and inference; they do not qualify live providers, real R2 resource policies, installed iOS/Android devices, memory/latency on phones or cross-device restoration. No background execution or automatic sending is introduced.
