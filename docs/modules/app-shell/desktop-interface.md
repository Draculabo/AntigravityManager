# Desktop interface

This reference describes the shared desktop presentation, accounts, Traffic Monitor, Model Playground,
proxy configuration and settings.

## System tray

The tray shows the Classic client's current account from the selected desktop or standalone
owner. **Refresh Current Quota** updates that account. **Switch to Next Account** uses the
existing account order and switches Classic. Refreshing a different account in Manager leaves the
tray on the Classic account.

The tray shows observed percentages for Gemini Pro, Gemini Flash, Gemini Image and Claude. When
multiple models contribute to a row, it shows the lowest reported percentage. A reported zero
stays at 0%. An unavailable row is omitted, with an unknown status if none is available. A
provider-blocked account shows its blocked status instead.

**Show Main Window** restores a minimized window or shows a hidden one. If a login launch
requests a hidden start and the native tray fails to initialize, Manager shows the main window
so it remains reachable.

## Language and interface zoom

Use **Settings → General** to choose the desktop language or interface zoom. The desktop saves
both preferences before applying them. A failed save leaves the last saved value active and offers
a retry for the failed selection. The desktop defaults to English, and the window and tray
use the saved language after restart. Language names in the selector stay the same when the
interface language changes.

The zoom choices are 75%, 90%, 100%, 110%, 125%, and 150%. Use the **View** menu, or press
Ctrl or Command with `+`, `-`, or `0` to zoom in, zoom out, or restore 100% in the focused window.
The shortcuts leave text fields and editors to handle their own keys. Existing profiles start at
100%, and the selected zoom is restored on restart. [Downgrade instructions](../../upgrade-guides/next/desktop-interface-zoom.md)
cover earlier desktop releases.

## Visual system

`src/styles/global.css` owns semantic light and dark colors, system font fallbacks and reduced-motion
behavior. Use semantic Tailwind tokens for surfaces, text, borders and primary actions. Keep account
quota and request-result colors tied to their existing domain status. Native form controls and
scrollbars follow the selected color scheme.

Use quiet, distinct sidebar, workspace and card surfaces. Reserve primary fills for the main action;
use borders and neutral backgrounds for secondary controls. Navigation and card hover states do not
move content. Sidebar collapse is immediate and retains its existing local preference.

The light theme uses white content surfaces on a neutral gray workspace with near-black primary
actions. The dark theme uses charcoal surfaces and light primary actions. Soft blue, mint and pale
yellow add restrained accents to page icons, account statistics and selected card headers. Sidebar
selection uses one consistent blue tint across features; tool-card headers share the same soft blue.
Card bodies remain neutral, and borders, spacing and typography provide the main hierarchy.

Supporting colors convey information, success, warnings and destructive actions. Each supporting
family has text, soft surface and border tokens with separate light and dark values. Soft accents
are accents rather than full-page fills, with darker equivalents in dark mode. Pair status
colors with labels or icons; color does not convey status alone. Account quota indicators use solid
status colors without gradients or glow. Charts retain distinct series colors, including a neutral
series. Text contrast is checked against both content surfaces and status backgrounds in Electron.

## Account interactions

The account summary labels counts directly. The toolbar separates account operations from selection,
filters and display preferences. All operations remain available when controls wrap in smaller
windows. Selection and card management controls are visible without hover and reachable by keyboard.

The network proxy button opens the existing per-account editor. The URL stays private to that editor;
replacement, removal, validation and save-on-blur behavior remain unchanged. Escape closes the dialog
and returns focus to its trigger.

The account toolbar has one local-account entry, "Import from this computer". It discovers supported
Antigravity and Antigravity IDE databases, the system credential store and supported Agent data.
The dialog validates and deduplicates discovered accounts, then shows a preview before confirmation.
The separate IDE-sync shortcut is not shown. Importing updates matching accounts through the existing
import service while retaining saved account settings and device information.

The sign-in dialog emphasizes browser sign-in and keeps manual code entry in a disclosure. That
disclosure opens automatically while browser sign-in is pending. Closing the dialog clears the
entered code. Import and export retain their existing file operations and cancellation handling.

The batch toolbar stays within the account workspace. Destructive actions require an application
dialog with the selected count and cancellation focused by default. Deletion uses the visible
account selection captured when the dialog opens. Pending actions disable the toolbar and cannot
be submitted twice; cancelling confirmation preserves the selection and restores trigger focus.

## Request details

The request detail dialog summarizes status, duration and input/output tokens before the metadata,
attempt history and full content. Labels and request outcomes use the selected language; additional
diagnostic fields remain available in a disclosure. Wide windows show three panes, while narrow
windows use keyboard-accessible tabs. Loading, unavailable records and failed reads have explicit
feedback, including retry for failed reads.

The body editor uses the installed CodeMirror light/dark themes to match the selected application
appearance and keep JSON text legible in both modes.

The traffic list handles Enter once when opening details. Closing details restores focus to the
request row. Request and attempt cURL actions keep their existing credential policy.

## Model playground

The playground view at `/playground` provides single-account generation, multi-account comparison,
dual-model comparison and account-wide model benchmarking.

- Single-model testing configures prompts, presets, system prompts, temperature, max output tokens
  and reasoning effort. The response card displays status, latency, TTFT, generation speed, E2E
  throughput, token breakdown and collapsible reasoning disclosures.
- Multi-account comparison evaluates one prompt across up to eight selected accounts concurrently with
  bounded pool concurrency, highlighting availability differences.
- Dual-model comparison displays a split workbench comparing two models or accounts side-by-side with
  delta indicators for speed and TTFT.
- Account model benchmarking runs sequential probes with randomized jitter delays across checked models,
  summarizing median and p95 latency, TTFT and throughput with Markdown export.
- Model visibility settings from application settings are respected across selectors, filtering out
  hidden models.

## Proxy configuration and settings

The proxy page keeps service status, start/stop, connection settings and automatic startup together.
Additional service options are available in a keyboard-accessible disclosure. Tool connections are
the default panel; model settings, request records and examples have separate tabs. Panels stay
mounted while hidden so changing tabs preserves their local input and disclosure state. Protocol
choices in examples are buttons with an explicit pressed state.

Settings retain their General, Models and Proxy categories. Client executable paths and launch
options sit in a disclosure with a description of when to change them. Opening or closing it does
not reset field drafts. File selection and clearing controls have accessible names. Existing
save-on-blur, service availability, secret-reveal and confirmation behavior remains in its owning
components. The proxy start confirmation returns keyboard focus to the service control on dismissal.

## Loading, empty states and notifications

Destructive notifications offer Report to GitHub and Details alongside any existing retry action.
They remain visible until dismissed, unless the caller provides a duration or a newer notification
replaces them. Details opens a scrollable, selectable plain-text snapshot of the available error
stack with credentials, email addresses and user-directory names masked. The dialog retains its
selected error when the notification closes or changes; Escape, the close icon and Close dismiss
it. Closing returns focus to the trigger while it is still mounted. Reporting copies environment
and the displayed details before opening the GitHub bug template for user review and submission.
Preparation and browser failures remain visible with retry; closing the dialog stays available.

`FeedbackState` is the shared presentation for loading, empty and failed reads. Loading states name
the work in progress and expose a busy status. Empty account and traffic views describe what appears
there and how to proceed; an account filter with no matches keeps its reset action. Failed account
reads retain retry, diagnostic details and bug-report actions.

An initial traffic read failure displays an error and retry instead of an empty list. If a background
refresh fails after records have loaded, those records stay visible with a warning and retry action.
These states use the existing query lifecycle and do not change storage or provider behavior.

Notifications use an icon, accent border and neutral content surface. Callers select `success`,
`warning` or `destructive` from the operation result; the default variant conveys information.
Batch account actions distinguish partial success from complete failure. The localized close button
is always visible and keyboard accessible, and notification actions retain their Radix behavior.
The existing notification limit, duration and lifecycle remain in `use-toast` and Radix.

## Device, import and tool dialogs

Device information, local account import, tool setup and configuration previews use a fixed
header and footer with a scrollable content area. Dialog headings reserve space for the close
button. Footer actions wrap with consistent spacing in narrow windows. Controlled dialogs
return focus to the element that opened them; feature-specific focus handlers take precedence.

Tool address fields explain the expected address and connect validation messages to the input.
OpenCode model setup explains when a model selection is required. Pending setup, device updates,
cache cleanup and account import disable their close button and retain their existing dismissal
guards. Tool restoration and removal confirmations focus cancellation first.

Failed configuration previews and device reads provide retry without exposing raw file errors.
Device refresh failures keep previously loaded information visible and disable writes until a
successful retry. Cache-location read failures are distinct from missing cache and prevent cleanup
until locations can be read. A partial cache cleanup is reported as a warning. These changes leave
the underlying configuration, device and cache operations in their existing modules.

## Scope and verification

These presentation conventions apply to the shared shell, the five views above and the account,
request, device, import and tool dialogs described here. Additional feature flows still require
their own behavior review. This is not
a claim of complete native platform integration.
See [desktop renderer checks](testing.md#desktop-workspace-checks) for the isolated Electron checks
and screenshots.
