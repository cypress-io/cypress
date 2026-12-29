# Vue to React migration

The Cypress app’s UI in `packages/app`, `packages/launchpad` and `packages/frontend-shared` is moving from Vue to React one piece at a time. This guide holds the reference material those changes share.

## Icons

React files get their icons from `@cypress-design/react-icon`. Don’t import `~icons/*` in a React file: those imports compile to Vue components. Leave the SVG files in `packages/frontend-shared/src/assets/icons` where they are while Vue code still uses them.

Import each icon by name:

```tsx
/** @jsxImportSource react */
import { IconObjectBook } from '@cypress-design/react-icon'

export function DocsIcon () {
  return <IconObjectBook size="16" strokeColor="indigo-500" fillColor="indigo-50" />
}
```

Named imports tree-shake. The generic `<Icon name="..." />` component doesn’t: it pulls in every icon in the registry.

### Size

An icon throws when it’s asked for a size it doesn’t ship, so use the size in the [table](#icon-table). To draw an icon at another size, keep the table’s `size` and set the width and height with classes.

The Vue icons are sized in `em`, with a minimum width and height taken from the `_x16` part of the name. That minimum has two effects to watch for:

- **Smaller size classes do nothing on the Vue icon.** The React icon has no minimum, so the same classes would shrink it. Leave them out.
- **Larger text makes the Vue icon grow.** In 18px text, a 16px icon draws at 18px. Set `w-[18px] h-[18px]` on the React icon to match.

An icon with no size in its name has no minimum, so it follows the font size around it. Add `w-[1em] h-[1em]` to the React icon to keep that, leaving out whichever one the usage already sets.

### Color

Replace the color classes on a cy icon with props:

- **`icon-dark-<color>`**: `strokeColor="<color>"`
- **`icon-light-<color>`**: `fillColor="<color>"`
- **`icon-dark-secondary-<color>`**: `secondaryStrokeColor="<color>"`
- **`icon-light-secondary-<color>`**: `secondaryFillColor="<color>"`
- **`group-hocus:icon-dark-<color>`**: `hocusStrokeColor="<color>"` with `interactiveColorsOnGroup`

Write each color as a string directly in the color prop, as in `strokeColor="jade-400"`. Tailwind only generates a color’s class when it finds that exact form. It misses a color in a ternary, a variable, a lookup object or a prop of your own component, and the icon can then draw in the text color. Tailwind also reads one line at a time, and an `{expression}` in a prop hides any color after it on that line. Put color props first, or give each prop its own line:

```tsx
// Tailwind misses this color
<IconObjectBook size={size} strokeColor="indigo-500" />

// Tailwind finds this one
<IconObjectBook strokeColor="indigo-500" size={size} />
```

The same goes for an icon that follows a parent’s `key={id}` on one line. When the color depends on state, render one element per color:

```tsx
{isPassing
  ? <IconStatusPassedSimple size="4" strokeColor="jade-400" />
  : <IconStatusFailedSimple size="4" strokeColor="red-400" />}
```

Some icons need a different mapping, which their notes in the table give. For example, `dot-solid_x4` draws on its light layer, so `icon-light-<color>` becomes `strokeColor="<color>"`.

Pass a color for every layer the icon has, unless the notes say its colors are built in. When a cy icon has no class for a layer, that layer draws in the color written in its SVG file. The replacement’s default can be different: usually the current text color for `strokeColor` and gray-200 for `fillColor`. So when a usage sets only `icon-dark-*`, or no color at all, look up the missing colors in the SVG file and pass them as props.

### Icon table

An exact match is the same drawing. Its color props can still differ, so read the notes. An approximate match looks slightly different. Design has approved every approximate match in the table, so you can port them without another review.

| cy icon | React icon | Size | Match | Notes |
| --- | --- | --- | --- | --- |
| `action-record_x16` | `IconActionRecord` | 16 | exact |  |
| `action-restart_x16` | `IconActionRestart` | 16 | exact | Drawn on the light layer today, so `icon-light-white` becomes `strokeColor="white"`. |
| `add-large_x16` | `IconActionAddLarge` | 16 | exact |  |
| `add-small_x16` | `IconActionAddSmall` | 16 | exact |  |
| `arrow-right_x16` | `IconArrowRight` | 16 | exact | Launchpad’s `Main.vue` draws it at 18px: add `w-[18px] h-[18px]` there. |
| `book` | `IconObjectBook` | 16 | exact | No size in its name. The one usage sets 16px. |
| `book_x16` | `IconObjectBook` | 16 | exact |  |
| `box-open_x48` | `IconObjectBoxOpen` | 48 | exact |  |
| `cancelled-solid_x16` | `IconStatusCancelledSolid` | 16 | exact | Always gray-400: the registry SVG has no color layer, so `strokeColor` does nothing. |
| `chain-link_x16` | `IconObjectChainLink` | 16 | exact |  |
| `chevron-down` | `IconChevronDownLarge` | 16 | exact | No size in its name, so it renders at 1em. Add `h-[1em]`, and `w-[1em]` unless the usage sets a width. Keep the `w-[10px]` or `max-w-[16px]` class each usage has. |
| `chevron-down-small_x16` | `IconChevronDownSmall` | 16 | exact |  |
| `chevron-right-small_x16` | `IconChevronRightSmall` | 16 | exact |  |
| `chevron-right_x16` | `IconChevronRightSmall` | 16 | exact |  |
| `circle-bg-question-mark_x16` | `IconActionQuestionMarkCircle` | 16 | exact |  |
| `circle-check_x16` | `IconCheckmarkOutline` | 16 | exact |  |
| `circle-check_x24` | `IconCheckmarkSolid` | 24 | approximate | The layers are swapped: `icon-dark-jade-100` becomes `fillColor`, `icon-light-jade-500` becomes `strokeColor`. Loses the faint outer ring. |
| `code-editor_x16` | `IconTechnologyCodeEditor` | 16 | exact |  |
| `command-key_x16` | `IconGeneralCommandKey` | 16 | exact |  |
| `commit_x14` | `IconTechnologyGitCommit` | 16 | approximate | Colors are fixed today: pass `strokeColor="gray-500"` and `fillColor="gray-100"`. Renders at 16px instead of 14px. |
| `copy-clipboard_x16` | `IconGeneralClipboard` | 16 | exact |  |
| `crosshairs_x16` | `IconGeneralCrosshairs` | 16 | exact |  |
| `cypress-logo_x16` | `IconTechnologyCypress` | 16 | exact |  |
| `dashboard-checkmark_x48` | `IconTechnologyDashboardCheckmark` | 48 | exact |  |
| `dashboard-fail_x48` | `IconTechnologyDashboardFail` | 48 | exact |  |
| `delete_x12` | `IconActionDelete` | 12 | exact |  |
| `delete_x16` | `IconActionDeleteLarge` | 16 | exact |  |
| `document-blank_x16` | `IconDocumentBlank` | 16 | exact |  |
| `document-code_x48` | `IconDocumentCode` | 48 | exact |  |
| `document-plus-minus_x16` | `IconDocumentPlusMinus` | 16 | exact |  |
| `document-plus_x16` | `IconDocumentPlus` | 16 | exact |  |
| `document-text_x16` | `IconDocumentText` | 16 | exact | The same drawing as `document-blank_x16`. |
| `dollar_x16` | `IconCurrencyUsd` | 16 | exact | The source box is 10x16. The one usage sets 16px. |
| `dot-outline-small` | `IconDotOutlineSmall` | 8 | exact | No size in its name. The one usage sets 8px. |
| `dot-solid_x4` | `IconStatusPlaceholderSimple` | 4 | approximate | `icon-light-*` becomes `strokeColor`. Colors under [Colors by file](#colors-by-file). |
| `drag-project_x80` | `IconTechnologyDragProject` | 48 | approximate | The same drawing in a 48px box, without the 80px file’s empty margin. Add a 16px margin to keep the 80px footprint. Don’t use padding, which shrinks the drawing, or stretch it to 80px. The dashed outline is `secondaryStrokeColor`. |
| `errored-outline_x16` | `IconWarningCircle` | 16 | exact |  |
| `errored-solid_x16` | `IconStatusErroredSolid` | 16 | exact | Color is fixed today: pass `strokeColor="orange-400"`. |
| `export_x16` | `IconActionExport` | 16 | exact | Two channels: the box is `secondaryStrokeColor` and the arrow `strokeColor`. Pass both. |
| `eye-closed_x16` | `IconGeneralEyeClosed` | 16 | exact | The slash follows the text color, not `strokeColor`, so set a text color class too. |
| `eye-open_x16` | `IconGeneralEyeOpen` | 16 | exact |  |
| `failed-solid_x16` | `IconStatusFailedSolid` | 16 | exact | Color is fixed today: pass `strokeColor="red-400"`. |
| `file-changes-added_x24` | `IconFileChangesAdded` | 24 | exact | Colors are built in. It takes no color props. |
| `file-changes-error_x24` | `IconFileChangesError` | 24 | exact | Colors are built in. It takes no color props. |
| `file-changes-skipped_x24` | `IconFileChangesSkipped` | 24 | exact | Colors are built in. It takes no color props. |
| `file-changes-warning_x24` | `IconFileChangesWarning` | 24 | exact | Colors are built in. It takes no color props. |
| `folder-outline_x16` | `IconObjectFolderLight` | 16 | exact |  |
| `folder-outline_x24` | `IconObjectFolderLight` | 24 | exact |  |
| `folder_x16` | `IconObjectFolderDark` | 16 | approximate | The layers are swapped: `icon-dark-*` becomes `fillColor`, `icon-light-*` becomes `strokeColor`. With no color class it draws in `fillColor="gray-900"` and `strokeColor="gray-800"`, so pass those. Sits 1px higher unless you pass `viewBox="0 0 16 14"`. |
| `globe_x16` | `IconGeneralEarth` | 16 | exact | Not `IconGeneralGlobe`, which is a different drawing. |
| `grommet_x16` | `IconDotOutlineLarge` | 8 | approximate | Needs 8px side margins to keep the 24px footprint. Colors under [Colors by file](#colors-by-file). |
| `infinity-loop_x18` | `IconTechnologyInfinityLoop` | 20 | exact | The file is 20x20 despite its name. |
| `laptop_x24` | `IconDeviceLaptop` | 24 | exact |  |
| `life-ring_x16` | `IconGeneralLifeRing` | 16 | exact |  |
| `lightning_x16` | `IconShapeLightningBolt` | 16 | exact | The source box is 14x16. Every usage sets 16px. |
| `loading_x16` | `IconLoading` | 16 | exact | Add `className="animate-spin"`. With no color class it draws in `strokeColor="indigo-400"` and `fillColor="gray-100"`, so pass those. For 24px and 48px spinners keep `size="16"` and the width and height classes. |
| `locked-project_x48` | `IconTechnologyLockedProject` | 48 | exact |  |
| `magnifying-glass_x16` | `IconObjectMagnifyingGlass` | 16 | exact |  |
| `no-internet_x48` | `IconTechnologyNoInternet` | 48 | approximate | Color under [Colors by file](#colors-by-file). The badge stays red. |
| `object-odometer_x24` | `IconObjectOdometer` | 24 | exact |  |
| `object-pin_x16` | `IconObjectPinModern` | 16 | exact |  |
| `octothorpe_x16` | `IconTechnologyOctothorpe` | 16 | exact |  |
| `office-building_x16` | `IconBuildingOfficeLarge` | 16 | exact |  |
| `paper-airplane_x16` | `IconObjectPaperAirplane` | 16 | exact |  |
| `passed-solid_x16` | `IconStatusPassedSolid` | 16 | exact | Color is fixed today: pass `strokeColor="jade-400"`. |
| `placeholder-solid_x16` | `IconStatusPlaceholderSolid` | 16 | exact | Color is fixed today: pass `strokeColor="gray-200"`. |
| `power-standby` | `IconActionPower` | 16 | exact | No size in its name, so it renders at 1em. Add `w-[1em] h-[1em]`. |
| `profile_x16` | `IconUserGeneralOutline` | 16 | exact |  |
| `puzzle-piece_x16` | `IconPuzzlePiece` | 16 | exact | Uses `fill-*` and `stroke-*` classes today: pass `strokeColor="gray-300"`, `fillColor="gray-50"`, `hocusStrokeColor="indigo-500"`, `hocusFillColor="indigo-50"` and `interactiveColorsOnGroup`. |
| `rate-high_x16` | `IconStatusSeverityHigh` | 16 | approximate | Colors are built in, so pass none. The drawing moves up to 1px. |
| `rate-low_x16` | `IconStatusSeverityLow` | 16 | approximate | Colors are built in, so pass none. Outline is solid gray-200 instead of 20% black, and the drawing moves up to 1px. |
| `rate-medium_x16` | `IconStatusSeverityMedium` | 16 | approximate | Colors are built in, so pass none. Outline is solid gray-200 instead of 20% black, and the drawing moves up to 1px. |
| `refresh_x16` | `IconActionRefresh` | 16 | approximate | Pass `viewBox="0 0 14 14"`, or it draws small and off center. |
| `restart_x16` | `IconActionRestart` | 16 | exact |  |
| `running-outline_x16` | `IconLoading` | 16 | exact | Colors are fixed today: pass `strokeColor="indigo-400"`, `fillColor="gray-100"` and `className="animate-spin"`. |
| `settings_x16` | `IconObjectGear` | 16 | exact |  |
| `status-download-done_x24` | `IconStatusPassedSolid` | 24 | approximate | Becomes a white check on a solid circle. Color under [Colors by file](#colors-by-file). |
| `status-download-pending_x24` | `IconStatusQueuedOutline` | 24 | approximate | Becomes a plain ring. Color under [Colors by file](#colors-by-file). |
| `status-errored-outline_x16` | `IconWarningCircle` | 16 | exact | Not `IconStatusErroredOutline`, which is a different drawing. |
| `status-failed_x12` | `IconStatusFailedSimple` | 12 | exact |  |
| `status-passed-solid_x16` | `IconStatusPassedSolid` | 16 | approximate | The check is a slightly different shape. The one usage passes no color: pass `strokeColor="jade-400"`. |
| `status-passed_x12` | `IconStatusPassedSimple` | 12 | exact |  |
| `status-pending_x12` | `IconStatusPendingOutline` | 12 | exact |  |
| `status-running_x16` | `IconLoading` | 16 | exact | Add `className="animate-spin"`. |
| `status-skipped_x12` | `IconStatusSkippedOutline` | 12 | exact |  |
| `tech-branch-h_x16` | `IconTechnologyBranchH` | 16 | exact |  |
| `technology-terminal_x16` | `IconTechnologyTerminal` | 16 | exact |  |
| `terminal_x16` | `IconTechnologyTerminal` | 16 | approximate | Drawn at 70% opacity and without the light title bar, so `icon-light-*` has nothing to color. |
| `test-results_x24` | `IconTechnologyTestResults` | 24 | exact | Every usage sets only `icon-dark-white`: pass `fillColor="gray-200"` too. Drop the `w-[16px] h-[16px]` classes, which have no effect on the 24px icon today. |
| `testing-type-component-solid_x24` | `IconTestingTypeComponentSolid` | 24 | approximate | Slightly different layout. The sidebar header uses `strokeColor="jade-600"` and `fillColor="jade-300"`. |
| `testing-type-component-solid_x64` | `IconTestingTypeComponentSolid` | 64 | exact |  |
| `testing-type-component_x16` | `IconTestingTypeComponent` | 16 | exact | Color is fixed to white today: pass `strokeColor="white"`. |
| `testing-type-component_x64` | `IconTestingTypeComponent` | 64 | exact |  |
| `testing-type-e2e-solid_x64` | `IconTestingTypeE2ESolid` | 64 | exact |  |
| `testing-type-e2e_x16` | `IconTestingTypeE2E` | 16 | exact | The launch button sets only `icon-dark-white`: pass `fillColor="jade-300"` there too. |
| `testing-type-e2e_x64` | `IconTestingTypeE2E` | 64 | exact |  |
| `user-outline_x16` | `IconUserGeneralOutline` | 16 | exact |  |
| `vertical-dots_x16` | `IconMenuDotsVertical` | 16 | exact |  |
| `warning_x16` | `IconWarningCircle` | 16 | exact |  |

### Colors by file

These usages have agreed colors:

- **`NoInternetConnection.vue`**: `IconTechnologyNoInternet` at 48 with `strokeColor="gray-500"`. Drop the jade secondary classes, which never applied.
- **`StatusBadge.vue`, on**: `IconDotOutlineLarge` at 8 with `strokeColor="jade-400"` and `fillColor="jade-400"`.
- **`StatusBadge.vue`, off**: `IconDotOutlineLarge` at 8 with `strokeColor="gray-200"` and `fillColor="gray-50"`. Today’s fill is missing because the class says `icon-dark-gray-50` instead of `icon-light-gray-50`.
- **`ManualInstall.vue`, installed**: `IconStatusPassedSolid` at 24 with `strokeColor="jade-400"`.
- **`ManualInstall.vue`, pending**: `IconStatusQueuedOutline` at 24 with `strokeColor="gray-300"`.
- **`DebugLoading.vue`, both dots**: `IconStatusPlaceholderSimple` at 4 with `strokeColor="gray-100"`.
- **`DebugTestLoadingContainer.vue`**: `IconStatusPlaceholderSimple` at 4 with `strokeColor="gray-50"`. Remove the `dotClass` prop: both callers pass the same color, and Tailwind wouldn’t find it in a prop of our own.
- **`SpecRunSummary.vue` and `FlakySpecSummary.vue`, separators**: `IconStatusPlaceholderSimple` at 4 with `strokeColor="gray-200"`.

The small dots in `RunStatusDots.vue` are all size 4, and the icon depends on the run’s status. Render one element per status, so that Tailwind finds each color:

- **Passed**: `IconStatusPassedSimple` with `strokeColor="jade-400"`
- **Running**: `IconStatusRunningSimple` with `strokeColor="indigo-400"`. It pulses, which the current dot doesn’t.
- **Failed**: `IconStatusFailedSimple` with `strokeColor="red-400"`
- **Errored and timed out**: `IconStatusErroredSimple` with `strokeColor="orange-400"`
- **No tests**: `IconStatusPlaceholderSimple` with `strokeColor="gray-400"`
- **Canceled, unclaimed, placeholder and any other status**: `IconStatusPlaceholderSimple` with `strokeColor="gray-300"`

### Icons already from the registry

Design approved these replacements for cy icons that are now gone. Port them unchanged:

- **Runs connected alert**: `IconArrowRight` in jade-500
- **CI prompt card**: `IconArrowRightLarge` in gray-400
- **Sidebar header, E2E**: `IconTestingTypeE2ESolid` at 24 in teal-600 and jade-300
- **Latest run, unclaimed**: `IconStatusQueuedOutline` in gray-300

### Logos

Use the registry’s logo where there is one. They ship at size 16 only:

- **Frameworks and bundlers**: `IconTechnologyLogoAngular`, `IconTechnologyLogoNextjs`, `IconTechnologyLogoReact`, `IconTechnologyLogoSvelte`, `IconTechnologyLogoVite`, `IconTechnologyLogoVue`, `IconTechnologyLogoWebpack`
- **CI providers**: `IconTechnologyLogoAwsCodebuild`, `IconTechnologyLogoBitbucket`, `IconTechnologyLogoCircleci`, `IconTechnologyLogoGitlab`
- **Editors**: `IconTechnologyLogoCursor`, which is black by default where the current logo is dark gray

These have no registry logo, or aren’t logos:

- **GitHub Actions**: render `assets/logos/github-actions.svg?url` in an `<img>`.
- **VS Code, Atom, WebStorm, Vim, Sublime Text and Emacs**: these come from the iconify `logos` collection today. Add each SVG to `assets/logos` when you port `ChooseExternalEditor.vue`, and render it in an `<img>`.
- **`mdi/computer` and `mdi/code`**: these generic icons are used in `ChooseExternalEditor.vue` and `ConfigCode.vue`. Choose a registry icon with design when you port each file.
- **`mdi/check`**: `Select.vue` marks the selected option with it, in jade-400. Use `IconCheckmark` at 16 with `strokeColor="jade-400"`, which design has approved.
