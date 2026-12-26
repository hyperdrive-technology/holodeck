# Holodeck asset marketplace: design brief

**Status:** proposal, 2026-12-26. **Design only: nothing here is built.** Items marked *open* are undecided.

Builds on two existing contracts, and does not replace them:

- holodeck-sdk `docs/PACKAGING.md`: `holodeck.package.v1` manifests, `HolodeckHost.installPackage`, ownership,
  "integrity and signatures are the host's job", `assetUrl(path)`.
- core `docs/EXTENSIONS_AND_LIBRARIES.md`: Hyperdrive extensions embed Holodeck packages by reference (§9.6, lane G1);
  `hyperdrive.package.v1` stays the marketplace unit on the Hyperdrive side; `@hyperdrive/ext-brewery` is the
  default-on core library.

## 1. User experience

1. The user opens **Assets** in the editor and browses a catalog: search, facets (engine, theme, library,
   provider, from `packageRoles`, never hand-declared), previews, licence and notices, size, network permissions.
2. **One click: Add to scene.** The editor resolves a version, verifies and pulls the files, pins them in the lock
   file, installs the package into `HolodeckHost`, and places the chosen asset in the scene. If it is already
   installed in a compatible version, the click only places it.
3. Failures leave the project unchanged (same all-or-nothing rule as `installPackage`): offline with nothing
   pinned, not authorised, integrity mismatch, `VERSION_CONFLICT`, missing requirement.

Packages with code (React components, providers) are labelled as such and need confirmation before first install
(PACKAGING.md §3.3). Data-only packages can be previewed without running third-party code.

## 2. HyperDrive-scoped defaults versus the brewery library

| | Embedded in HyperDrive | Standalone Holodeck editor |
|---|---|---|
| Process libraries and related assets | **Built in. Always present, no install step** | **Not pre-installed.** Only by clicking and pulling from the marketplace |
| Catalog of installed assets at first start | The built-in sets | **Empty** (engine primitives and default theme only, which belong to the engine package) |
| Brewery domain library (`hyperdrive-ext-brewery`) | Default-on core library (current behaviour) | Not present |
| Other libraries | Marketplace, on demand | Marketplace, on demand |
| Removing a built-in | Not offered; owned by the host | Normal uninstall |

**How the context is decided (proposal):** not by sniffing. The *host* declares it when it creates the editor:

```ts
createAssetService({
  marketplace,                        // §3
  builtins: hyperdriveBuiltins,       // [] (the default) for standalone
});
```

Built-ins are ordinary `holodeck.package.v1` packages installed with `owner = <host extension id>`, so
`uninstallPackage` already refuses to remove them (`NOT_OWNER`), and a marketplace click on one shares it rather
than installing twice. Standalone builds must not bundle the built-in sets at all (no dead bytes, no accidental
default); this is checkable in CI by inspecting the standalone bundle.

**What is in the HyperDrive default set** is a list owned by HyperDrive (core), not by Holodeck. Proposed rule:
*generic process libraries* (`holodeck.process` and what it `requires`) are HyperDrive defaults; *domain
libraries* (brewery and future industries) are separate, broader catalog content, even though brewery is default-on
today for the M1 demo. *Open:* see §8 Q1.

## 3. Marketplace service: one interface, two backends

The marketplace is designed as a real internet-facing service from the start. Development and all tests use a
static mock. **Editor code is identical in both; only the backend object changes.**

```ts
interface Marketplace {
  search(query: { text?: string; engine?: string; role?: string; cursor?: string }): Promise<Page<Listing>>;
  listing(id: string): Promise<Listing>;                 // description, licence, previews
  versions(id: string): Promise<VersionInfo[]>;          // version, engines, requires, integrity, signature, size, protected, yanked
  download(id: string, version: string): Promise<Artifact>; // bytes (tarball or encrypted blob)
  entitlement?(id: string, version: string): Promise<KeyGrant>; // protected assets only, §7
}
```

Errors are typed and shared: `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `NO_MATCHING_VERSION`, `OFFLINE`,
`INTEGRITY_MISMATCH`, `RATE_LIMITED`.

**Live service (production path).** HTTPS JSON API under `/v1`; OIDC sign-in (device flow for desktop), short-lived
access tokens, per-org entitlements checked server-side on every `download` and `entitlement`; immutable version
artifacts in object storage behind signed URLs and a CDN; signed version index (so a compromised CDN cannot
substitute content); yank/deprecate without deletion; publisher accounts and review; rate limits, audit log,
malware and licence scanning. Tokens live in the host's secret store, never in documents, lock files or projects.

**Static mock (dev and CI).** A directory: `index.json`, `packages/<id>/versions.json`, `packages/<id>/<version>.tgz`,
served as files or read from disk. It answers the same methods, including errors (fixtures for `FORBIDDEN`,
`NO_MATCHING_VERSION`, corrupted bytes, offline). No network, no auth server. A contract test suite runs against
both backends so the mock cannot drift from the service.

**Toggle.** One setting chosen by the host: `HOLODECK_MARKETPLACE=mock:<dir-or-url> | https://…`. Default in dev and
CI: mock. Production builds refuse `mock:`. The toggle selects the object passed to `createAssetService`; nothing
else branches on it.

## 4. Versions, lock file, offline

Imports behave like a package manager.

**Declaration** (project manifest, hand-editable): an exact version or a range per upgrade cycle.

```json
{ "assets": {
    "holodeck.process": "1.4.2",
    "holodeck.discrete": "~1.4.0",
    "acme.pumps": "^1.4.0",
    "acme.robots": ">=1.4.0"
} }
```

exact = never moves; `~` = patch cycle; `^` = minor cycle; `>=` = includes majors. These are the forms the SDK
already parses (`version.ts`: `*`, exact, `^`, `~`, `>=`).

**Resolution flow:** range → concrete version → pinned in the lock file → files pulled into the project.
The highest non-yanked version satisfying the range, the engine's `apiVersion`, and all other requirers wins.
`requires` is resolved transitively. Two incompatible requirements are a `VERSION_CONFLICT`: there are no
side-by-side versions (PACKAGING.md §4).

**Lock file** (`holodeck.lock.json`, committed with the project):

```json
{ "lockVersion": 1,
  "packages": {
    "acme.pumps": {
      "version": "1.4.7", "range": "^1.4.0",
      "integrity": "sha512-…", "signature": "…",
      "source": "marketplace", "requires": { "holodeck.process": "^1.4" },
      "path": "holodeck_assets/acme.pumps", "protected": false
    } } }
```

Rules:

- Opening a project uses the lock, never the range. Versions change only on an explicit **Update** (which shows
  what will move) or when a declaration changes so the pin no longer satisfies it.
- Integrity is verified on pull and on load, before `installPackage`. A mismatch is a hard error.
- Yanked versions still load from a lock, with a warning; they are never newly resolved.

**Offline:** once resolved and pinned, everything needed is inside the project (files, manifest, lock), so opening,
editing and rendering need no network, no sign-in and no registry. Assets are addressed through `assetUrl()` against
the local path, so no asset may reference a remote URL at runtime. Providers that talk to live backends are data,
not assets, and are naturally offline-unavailable.

## 5. Copy-in versus versioned dependency

*Open, with a leaning.* The repeatability and offline rules point to **copy-in with a pinned lock entry**: files
are vendored into `holodeck_assets/`, the lock records version and integrity. The alternative (only a dependency
entry, files fetched by a package manager into `node_modules` or a cache) is leaner but needs a warm cache or a
registry for offline use, and does not exist for a browser-only editor.

Copy-in costs: larger repositories (GLBs; consider Git LFS), and local edits to vendored files. Proposal: vendored
files are read-only; an edit is a **fork** into a project-owned package, so integrity stays meaningful.

## 6. Relation to private npm distribution

Two distribution paths with different consumers; they share the package format, not the transport.

| | Private npm (now) | Marketplace (later) |
|---|---|---|
| Audience | Developers building products on Holodeck | Editor users adding assets |
| Unit | SDK, engines, libraries: `@hyperdrive-technology/holodeck-*`, imported as `@holodeck/*` via `npm:` aliases | `holodeck.package.v1` packages |
| Resolution | pnpm + `pnpm-lock.yaml` | §4 resolver + `holodeck.lock.json` |
| Auth | registry token | user/org sign-in and entitlements |

A library is already both an npm package and a Holodeck package, so the same publish build can feed both. The
marketplace must not require npm at runtime, and npm tokens must never ship in an editor. HyperDrive built-ins
(§2) arrive through npm at HyperDrive build time; standalone Holodeck gets the same content through the
marketplace. PACKAGING.md §8 already allows `{ "npm": … }` and `{ "tarball": …, "integrity": … }` references,
so air-gapped sites can import a tarball and lock it the same way.

## 7. Protected (vendor) assets: encrypted variant

A version may be flagged `protected`. It resolves and pins exactly like any other, but:

- installs as an **encrypted blob** (`holodeck_assets/acme.pumps.hdpack`) referenced by the lock
  (`"protected": true`, integrity over the ciphertext, a key id, never a key);
- is **decrypted in memory only**, by the asset loader, and served to the renderer through `assetUrl()` as
  blob URLs or buffers; plaintext is never written to disk, logs, exports or caches;
- does not appear as browsable source in the project file tree (at most one opaque entry, §8 Q4).

**Limit that must be stated to vendors:** this deters casual copying; it is not DRM that defeats a determined
reverse engineer. The machine that renders a model holds the plaintext and the key in memory, and a browser user
can capture geometry, textures or code from dev tools or the GPU. A native host (OS keychain, hardware-backed
keys, signed builds) raises the bar, a plain web editor much less. Do not promise more than that; contracts and
licences carry the rest. Protected **code** packages are weaker still (the JS must be executed); the first version
should protect data-only assets.

**Backends.**
- *Offline:* requires a key or licence grant cached at install time, wrapped to this user or device, with a stated
  expiry policy. This is in direct tension with "pinned means fully offline": a revocable or expiring grant can
  break an offline plant. *Open.*
- *Static mock:* ships real encrypted fixtures with a published test key returned by the mock `entitlement()`, so
  the decrypt path is exercised in CI with identical editor code. Test keys are rejected by production builds.
- *Live service:* `entitlement()` checks the licence and returns a content key wrapped to the client's public key.

**Open questions.** Key generation, storage, rotation, revocation and recovery; what export, project sharing, git
and CI do (proposal to evaluate: the blob travels, the recipient needs their own entitlement, a missing one shows
a placeholder, never a silent drop); encryption **per asset, per package version, or per catalog** (per version is
the natural starting point: one leaked key exposes one version); whether built-in HyperDrive sets are ever
protected; what a protected package may expose unencrypted for browsing (name, icon, preview).

## 8. Open questions

1. Exactly which packages form the HyperDrive default set, and does brewery remain default-on once M1 is done?
2. Are marketplace assets **packages, registry entries, or scene templates**? Proposal: the versioned unit is a
   package; a *catalog item* is a contribution inside it (what "add to scene" places); a scene template is a
   document with `requires`, so adding it resolves its packages. To confirm.
3. Copy-in or versioned dependency (§5)? Is vendoring acceptable for repository size?
4. **Project file tree** (open; no decision). Assets can be seen in the file tree, but how do vendored and
   marketplace packages appear, or not appear? Options to discuss: hidden entirely (managed only in an Assets
   panel); one collapsed read-only node per package showing name, version and licence; fully browsable read-only
   files. What happens when a package's internal files should not be editable or browsable? Plain packages could
   be read-only with fork-to-edit; protected packages can only be opaque (§7). Does search, export or MCP/agent
   access follow the same visibility rule as the tree? (It should not be possible to read through them what the
   tree hides.) Dez's original remark about vendor packages was cut off; ask them what they meant.
5. Where do the lock file and declarations live for a HyperDrive project versus a standalone Holodeck document
   (`requires` in `holodeck.document.v1` is a range today)?
6. Do ranges need upper bounds or pre-releases beyond the SDK's current subset?
7. Signing: who signs (publisher, marketplace, both), and how is the trust store updated offline?

## 9. Suggested build order (later)

`Marketplace` interface and contract tests → static mock → resolver, lock file and integrity → one-click add UI →
standalone/embedded built-in wiring → live service and auth → protected assets (after the key questions are answered).
