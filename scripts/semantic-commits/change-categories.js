const changeLinkPhrases = {
  default: {
    hasIssue: 'Addresses',
    onlyPR: 'Addressed in',
  },
  fix: {
    hasIssue: 'Fixes',
    onlyPR: 'Fixed in',
  },
}

const userFacingChanges = {
  breaking: {
    description: 'A breaking change that will require a MVB',
    section: '**Breaking Changes:**',
    message: changeLinkPhrases.default,
    breaking: true,
    release: 'major',
  },
  dependency: {
    description: 'A change to a dependency that impacts the user',
    section: '**Dependency Updates:**',
    message: changeLinkPhrases.default,
    release: 'patch',
  },
  deprecation: {
    description: 'An API deprecation notice for users',
    section: '**Deprecations:**',
    message: changeLinkPhrases.default,
    release: 'minor',
  },
  feat: {
    description: 'A new feature',
    section: '**Features:**',
    message: changeLinkPhrases.default,
    release: 'minor',
  },
  fix: {
    description: 'A bug or regression fix',
    section: '**Bugfixes:**',
    message: changeLinkPhrases.fix,
    release: 'patch',
  },
  misc: {
    description: 'Misc user-facing changes, like a UI update, which is not a fix or enhancement to how Cypress works',
    section: '**Misc:**',
    message: changeLinkPhrases.default,
    release: 'patch',
  },
  perf: {
    description: 'Changes that improves performance',
    section: '**Performance:**',
    message: changeLinkPhrases.fix,
    release: 'patch',
  },
}

const changeCatagories = {
  ...userFacingChanges,
  chore: {
    description: 'Changes to the build process or auxiliary tools and libraries such as documentation generation',
    release: false,
  },
  docs: {
    description: 'Documentation only changes',
    release: false,
  },
  refactor: {
    description: 'A code change that neither fixes a bug nor adds a feature that is not user-facing',
    release: false,
  },
  revert: {
    description: 'Reverts a previous commit',
    release: false,
    revert: true,
  },
  test: {
    description: 'Adding missing or correcting existing tests',
    release: false,
  },
  internal: {
    description: 'Features or fixes available to internal Cypress users only',
    release: false,
  },
}

// Used by @semantic-release/commit-analyzer to determine next version for npm packages
const releaseRules = Object.entries(changeCatagories).map(([type, attrs]) => {
  return {
    type,
    breaking: attrs.breaking,
    release: attrs.release,
    revert: attrs.revert,
  }
})

// https://github.com/conventional-changelog/conventional-changelog/blob/master/packages/conventional-changelog-angular/parser-opts.js
const parserOpts = {
  headerPattern: /^(\w*)(?:\((.*)\))?: (.*)$/,
  headerCorrespondence: [
    'type',
    'scope',
    'subject',
  ],
  noteKeywords: ['BREAKING CHANGE'],
  // Case-sensitive, unlike the parser's default, so a body line like "breaking change is the ESLint 10 minimum" isn't a note
  notesPattern: (keywords) => new RegExp(`^[\\s|*]*(${keywords})[:\\s]+(.*)`),
  // eslint-disable-next-line regexp/no-super-linear-backtracking -- runs once per commit message of this repo in CI; anchored, so the worst case is quadratic in one whitespace run
  revertPattern: /^(?:Revert|revert:)\s"?([\s\S]+?)"?\s*This reverts commit (\w*)\./i,
  revertCorrespondence: ['header', 'hash'],
}

// The angular preset already titles feat, fix and perf, and drops every other type that has no notes
const changelogSectionTitles = Object.fromEntries(
  Object.entries(userFacingChanges)
  .filter(([type]) => !['feat', 'fix', 'perf'].includes(type))
  .map(([type, { section }]) => [type, section.replace(/[*:]/g, '')]),
)

// Used by @semantic-release/release-notes-generator to render npm package changelogs
const writerOpts = {
  async transform (commit, context) {
    const { default: createAngularPreset } = await import('conventional-changelog-angular')
    const { transform } = createAngularPreset().writer
    const title = changelogSectionTitles[commit.type]

    if (!title) {
      return transform(commit, context)
    }

    // Passed as `feat` only so the preset keeps it
    const patch = transform({ ...commit, type: 'feat' }, context)

    return { ...patch, type: title }
  },
}

const migrationGuideBlurb = (version) => `Please read our Migration Guide which explains the changes in more detail and how to change your code to migrate to Cypress ${version}.`

module.exports = {
  changeCatagories,
  parserOpts,
  releaseRules,
  userFacingChanges,
  migrationGuideBlurb,
  writerOpts,
}
