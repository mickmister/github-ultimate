# EditCopy attribution and provenance

`extension/editor.js` is adapted from coreyrab/EditCopy:
https://github.com/coreyrab/editcopy/tree/3a6663206e5def3e42577ebeb389425cc26ab5b5

Original source: https://raw.githubusercontent.com/coreyrab/editcopy/3a6663206e5def3e42577ebeb389425cc26ab5b5/copy-editor.js

Verified original SHA-256: `852c74502b77e706337f2d0fb2bc13cbe44034653c9ec82bd82501db00bbfb63`.
The pinned upstream README declares **MIT**. No separate LICENSE file or
copyright notice was supplied with the source. `LICENSE` contains the full
standard MIT notice, with upstream attribution supplied here rather than
claiming that upstream provided that exact notice/year.

Local changes: opt-in packaging; direct-text preservation/restoration; excluded
form/script/style/SVG elements; escaped tag names; clipboard-denial selectable
Markdown; lifecycle cleanup; reset/stop; URL query/fragment omission. Upstream's
fixed trusted UI templates remain HTML; all interpolated page-derived strings
are escaped or assigned as text/value. No remote loader is retained.
