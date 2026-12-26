# Holodeck asset marketplace: design brief

**Status:** proposal, 2026-12-26. **Design only: nothing here is built.** Items marked *open* are undecided.

## Standing security principle

**All marketplace-sourced code is untrusted by default.** This applies to every asset type (plain JS/TS, WASM and
protected packages) and to any other third-party code integrated into Holodeck. It overrides anything below that
could be read otherwise.

1. **Every package runs sandboxed.** The sandboxed iframe is the universal boundary (§8). Where there is no iframe
   (the supervisor runtime), the restricted WASM loader is the boundary.
2. **Authorisation follows token best practice:** short-lived, rolling, least-privilege and never exposed to
   package code (§8.1).
3. **Scope is per package:** only the controller API permissions it explicitly declared **and** the user explicitly
   granted.
4. **Nothing outside that scope,** even with a valid credential for other surfaces. The controller checks the
   calling package's own grant on every request; authority held by the user, the host page or another package is
   never lent to it.

Which transport carries the authorisation is deliberately open pending a security review (§8.2).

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

Packages with code (React components, animators, providers) are labelled as such and need confirmation before first
install (PACKAGING.md §3.3). That confirmation is not a trust grant: all user and marketplace code runs sandboxed
(§8). Data-only packages can be previewed without running third-party code.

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
today for the M1 demo. *Open:* see §9 Q1.

## 3. Marketplace service: one interface, two backends

The marketplace is designed as a real internet-facing service from the start. Development and all tests use a
static mock. **Editor code is identical in both; only the backend object changes.**

```ts
interface Marketplace {
  search(query: { text?: string; engine?: string; role?: string; cursor?: string }): Promise<Page<Listing>>;
  listing(id: string): Promise<Listing>;                 // description, licence, previews
  versions(id: string): Promise<VersionInfo[]>;          // version, engines, requires, integrity, signature, size, protected, yanked
  download(id: string, version: string): Promise<Artifact>; // bytes: tarball, or manifest + WASM module if protected (§7)
}
```

Errors are typed and shared: `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `NO_MATCHING_VERSION`, `OFFLINE`,
`INTEGRITY_MISMATCH`, `RATE_LIMITED`.

**Live service (production path).** HTTPS JSON API under `/v1`; OIDC sign-in (device flow for desktop), short-lived
access tokens, per-org entitlements checked server-side on every `download`; immutable version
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
are vendored into `holodeck_assets/` (a protected package as its manifest and `.wasm`, §7), the lock records version
and integrity. The alternative (only a dependency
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

## 7. Protected (vendor) packages: WebAssembly

**Decided (Dez).** A publisher may opt a package into protection. A protected package ships as a **compiled
WebAssembly module** instead of JavaScript and loose asset files. The goal is closed-source but consumable: hidden
and locked from the user, hard to reverse engineer, fully usable offline. It is not a claim of unbreakability.

**Opt-in only.** Everything else, including most user-authored assets and all ordinary libraries, stays plain
JavaScript/TypeScript and loose files. Nothing is compiled to WASM unless the package is marked protected.

### 7.1 Base scheme (no keys)

```
holodeck_assets/acme.pumps/
  holodeck.package.json    readable: id, name, version, licence, engines, contributes, permissions, "protected": true
  package.wasm             the package's logic and its asset bytes
```

- The manifest stays readable so hosts can list, resolve and check the package without running it.
- Logic is **compiled** to WASM from a language that compiles to it (Rust, AssemblyScript and similar). Running
  JavaScript inside an interpreter compiled to WASM does not count: the source or bytecode travels in the binary
  and can be lifted out, so original JavaScript must not be shipped that way.
- Asset bytes (GLB, SVG, parameters) are stored **scrambled** in the module's data and decoded by the module on
  request. This matters: plain WASM data segments can be dumped with ordinary tools, so merely embedding a GLB
  protects nothing.
- The host asks the module for contributions and asset bytes and serves them through `assetUrl()` as buffers or
  blob URLs. Decoded bytes are never written to disk, logs, exports or caches.
- **No runtime key and no rolling key.** The binary itself is the obfuscation. Nothing to distribute, rotate or
  expire.
- Pinned in `holodeck.lock.json` like any package: exact version, `"protected": true`, integrity over the `.wasm`
  and the manifest. Same resolution flow, same copy-in, same `VERSION_CONFLICT` rules.

React components and other UI code cannot be protected this way. A protected package supplies data and logic;
the engine's own (public) components render it.

**Limit that must be stated to vendors.** WASM raises the bar; it is not DRM. A determined attacker with a
decompiler can still analyse the module, find the unscrambling code, or read decoded geometry and textures from
memory or the GPU. Licences and contracts cover the rest.

### 7.2 Runtime-agnostic

A protected package executes **identically on the supervisor runtime and in the browser** (there inside the §8
iframe): the same `.wasm` file,
unmodified, with no environment-specific code branches. For example, a function that acts on an alarm runs
wherever the host chooses to call it, and also works outside a browser. That portability is a property of
whatever is compiled; it is a bonus, not a reason to compile ordinary assets.

To keep it true: one small, versioned host ABI; no imports of DOM, filesystem, network, clock or random
(the host passes time, state and data in as arguments); a conformance test that runs the same module in both
hosts and compares outputs. A core WASM module with a plain ABI is preferred over the component model, which
browsers do not load directly and would need a per-environment build step.

### 7.3 Offline, mock, live

- **Offline:** everything is in the project. No network, sign-in or licence check to open a pinned project.
- **Static mock (dev and CI):** serves real `.wasm` fixtures built from a sample protected package, so loading,
  scrambled assets and both execution hosts are tested with identical editor code.
- **Live service:** authentication and entitlement gate the **download**; after that the package behaves offline.
  Publishing a protected package means uploading the compiled module; the service needs no source.

### 7.4 Optional key hardening (future add-on, not part of the base scheme)

If a vendor needs more, the module's asset data could additionally be encrypted with a key held by the licence.
Condition of acceptance: it must not break the offline guarantee. The key would be delivered at install, stored
in the OS keychain (or with the project), never expire on a timer and never need a network to renew. A rolling
key could change only at version boundaries, when the user is already online to download. Not to be built until
there is a concrete demand.

### 7.5 File tree, export and sharing

Protected packages never appear as browsable source: the project file tree shows at most one opaque entry
(see §9 Q4). Export and project sharing carry the `.wasm` and lock entry unchanged, so the recipient can use it
offline. *Open:* whether licences permit that, or whether a host should enforce per-user or per-org use (that
needs the §7.4 add-on and trades away simplicity).

### 7.6 Still open for protected packages

The ABI and its versioning; which source languages and build tool publishers get; the manifest change needed
(today `entry` names a JavaScript module and unknown fields are errors, so this is a schema version bump);
signing; resource limits for running vendor modules in the supervisor; whether built-in HyperDrive sets are ever
protected.

## 8. Sandboxing all user and marketplace code

**Required (Dez): iframe-first.** A sandboxed iframe is the execution environment for **all** user code and the
security boundary. Regular JavaScript and TypeScript run in it by default. An author may also run WASM inside it,
but that is never required. The only way out is an explicit, allowlisted `postMessage` API: no direct access to
the parent page, storage, network or any other controller surface.

No user or marketplace code is trusted. This supersedes the trusted-install assumption in
PACKAGING.md §3.3 ("hosts treat them as trusted installs"), which should be updated when this is built. A package
must not be able to reach anything outside its sandbox: not the host page, its storage, its session, or the rest of
the controller.

| Surface | Today (core) | Required |
|---|---|---|
| Hyperdrive React component preview | iframe without `sandbox`, same origin, parent injects its React | sandboxed iframe (**security task, first**) |
| Control screen Holodeck editor (custom components, animators, providers) | runs in the main page | same sandboxed iframe model |
| Protected WASM packages | (not built) | the same iframe in the browser; restricted loader everywhere |

**Iframe rules**

- Separate origin from the app (an opaque origin, or a dedicated sandbox origin).
- `sandbox="allow-scripts"` and **never** `allow-same-origin`: scripts run, same-origin access does not. No
  top-navigation, popups, forms or downloads.
- Restrictive CSP, starting from `default-src 'none'`, adding only the bundle's own script, style, image and blob
  sources. No `connect-src` by default.
- The frame gets its own copy of React and the engine. Nothing is injected by reference from the parent.
- The only channel is a versioned, schema-validated message bridge with an **allowlist of message types**;
  anything unknown is dropped. The parent checks the sender, exposes the
  narrowest operations (scene load/save, bound values, requested writes) and authorises each one. A write to plant
  equipment is decided by the parent and host, never by the frame.
- The frame has no network. Providers that need it (`permissions.network`) ask over the bridge, and a parent-side
  proxy limits each request to the declared origins. Secrets stay in the parent: the frame never receives them.

The editor canvas and the package code it renders therefore live together inside the frame; host chrome lives
outside. This affects the engine API (today `ProcessEditor` takes a live registry and callbacks) and needs a
bridge-friendly form. Engine built-ins can stay in-process only when no third-party code is loaded.

**The supervisor runtime has no iframe.** The same rule applies there through the WASM loader: a module gets only
the imports the host lists. Plain JS/TS packages run in the browser frame only; anything that must also run on the
supervisor has to be compiled to WASM.

**WASM loader rules** (in addition to §7): instantiate with an explicit import list and nothing ambient; accept only
the ABI's exports and reject others; cap linear memory; bound execution (a terminable worker with a deadline in the
browser, fuel or epoch limits on the supervisor); treat returned data as untrusted and validate it. Running as WASM
hides source; it is not by itself authority control, which comes from what the host imports and accepts.

**Open:** bridge protocol and performance for live animation; where `assetUrl()` resolves inside an opaque origin;
how built-in HyperDrive sets are treated (first-party, but sharing a frame with third-party code gives it their
access).

### 8.1 Authorising controller calls from the frame

Each sandboxed frame reaches controllers only through an explicit **controller API** carried on the allowlisted
message channel. Requirements:

1. **Explicit grant.** A package may call controllers only because the user or host allowed that package to.
2. **Not exfiltratable.** The frame has its own authorisation, but never holds it as a readable value. Frame code
   sends method and arguments; the host bridge attaches the credential outside the frame, and no response, error
   or log sent into the frame may contain it. The controller identifies the caller from the bridge's channel for
   that frame, never from anything the frame claims about itself.
3. **Short-lived and rolling.** Credentials rotate automatically on a short interval (minutes), so a captured one
   is nearly useless. Revoking the grant or closing the frame ends it at once.
4. **Least privilege.** Scoped to the controller API methods (and targets) the package **declared** and the user
   approved. The controller enforces the scope; the bridge allowlist is a second check, not the only one. A new
   version that asks for more needs a new approval. This needs a manifest field for declared controller methods.

Issuing and rotation are done by the local controller or host, so none of this needs internet access.

### 8.2 Authorisation transport: **open decision** (pending security review)

| | A. Bearer token attached by the bridge | B. HttpOnly cookie for the controller API origin | C. Server-side session, opaque id |
|---|---|---|---|
| Frame can read it | No (never sent in) | No | No |
| Host page script can read it | Yes, it is in bridge memory: a host XSS can copy it | **No** | The id yes, unless it is carried in an HttpOnly cookie |
| What a stolen value gives | Its scopes until expiry, from anywhere (unless sender-bound) | Cannot be read; a host XSS can still *use* it | Its scopes until expiry or revocation; the server can bind and kill it |
| Short-lived, rolling | Easy: short expiry plus refresh; revocation before expiry needs a deny list | `Set-Cookie` rotation; refresh races to handle | Easy: rotate the id, revoke instantly |
| Least privilege per package | Good: scopes per token | **Poor:** cookies are per origin, not per package or frame; the bridge must pick and police scope | Good: scopes in the session record, one per frame |
| Other costs | Signing keys on controllers | CSRF defences; awkward for non-browser hosts and several controllers | Session state on each controller |

**Recommended default: C**, one session per package instance, its opaque id kept by the bridge (on the server side
where the host has one). It gives per-package scope and immediate revocation, which matter most for operator
writes. **Not decided:** a security review chooses, including whether the bridge itself can live server-side. A
bridge running in the host page can protect the credential from the frame, not from a compromised host page.

## 9. Open questions

1. Exactly which packages form the HyperDrive default set, and does brewery remain default-on once M1 is done?
2. Are marketplace assets **packages, registry entries, or scene templates**? Proposal: the versioned unit is a
   package; a *catalog item* is a contribution inside it (what "add to scene" places); a scene template is a
   document with `requires`, so adding it resolves its packages. To confirm.
3. Copy-in or versioned dependency (§5)? Is vendoring acceptable for repository size?
4. **Project file tree** (open; no decision). Assets can be seen in the file tree, but how do vendored and
   marketplace packages appear, or not appear? Options to discuss: hidden entirely (managed only in an Assets
   panel); one collapsed read-only node per package showing name, version and licence; fully browsable read-only
   files. What happens when a package's internal files should not be editable or browsable? Plain packages could
   be read-only with fork-to-edit; protected packages are hidden or a single opaque entry, never browsable (§7). Does search, export or MCP/agent
   access follow the same visibility rule as the tree? (It should not be possible to read through them what the
   tree hides.) Dez's original remark about vendor packages was cut off; ask them what they meant.
5. Where do the lock file and declarations live for a HyperDrive project versus a standalone Holodeck document
   (`requires` in `holodeck.document.v1` is a range today)?
6. Do ranges need upper bounds or pre-releases beyond the SDK's current subset?
7. Signing: who signs (publisher, marketplace, both), and how is the trust store updated offline?

## 10. Suggested build order (later)

Preview-iframe hardening (independent of the marketplace, core `.agents/TODO.md`) → sandbox frame and bridge →
`Marketplace` interface and contract tests → static mock → resolver, lock file and integrity → one-click add UI →
standalone/embedded built-in wiring → live service and auth → protected WASM packages (ABI first).
