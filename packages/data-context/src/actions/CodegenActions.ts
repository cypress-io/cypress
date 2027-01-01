import type { NexusGenObjects, NexusGenUnions } from '../gen/nxs.gen'
import assert from 'assert'
import path from 'path'
import type { DataContext } from '..'
import { SpecOptions, codeGenerator } from '../codegen'
import templates from '../codegen/templates'
import type { CodeGenType } from '../gen/graphcache-config.gen'
import { visit } from 'ast-types'
import { isInsideDirOnDisk } from '../util/isInsideDir'

interface ReactComponentDescriptor {
  exportName: string
  isDefault: boolean
}

export class CodegenActions {
  constructor (private ctx: DataContext) {}

  async getReactComponentsFromFile (filePath: string, reactDocgen?: typeof import('react-docgen')): Promise<{ components: ReactComponentDescriptor[], errored?: boolean }> {
    try {
      const project = this.ctx.currentProject

      assert(project, 'Cannot read a component without currentProject.')

      const componentPath = path.resolve(project, filePath)

      if (!(await isInsideDirOnDisk(project, componentPath))) {
        throw new Error(`Cannot read a component outside of the project: ${filePath}`)
      }

      let actualReactDocgen = reactDocgen

      if (!actualReactDocgen) {
        actualReactDocgen = await import('react-docgen')
      }

      const { parse: parseReactComponent, builtinResolvers: reactDocgenResolvers } = actualReactDocgen

      const src = await this.ctx.fs.readFile(componentPath, 'utf8')

      const exportResolver: ExportResolver = new Map()
      const result = parseReactComponent(src, {
        resolver: findAllWithLink(exportResolver, reactDocgenResolvers),
        babelOptions: {
          configFile: false,
          parserOpts: {
            plugins: ['typescript', 'jsx'],
          },
        },
      })

      const resolvedDefs = result.reduce<ReactComponentDescriptor[]>((acc, descriptor) => {
        const displayName = descriptor.displayName || ''
        const resolved = exportResolver.get(displayName)

        // Limitation of resolving an export to a detected react component means we will filter out
        // some valid components, but trying to generate them without knowing what the exportName is or
        // if it is a default export will lead to bugs
        if (resolved) {
          acc.push(resolved)
        }

        return acc
      }, [])

      return { components: resolvedDefs }
    } catch (err) {
      this.ctx.debug(err)

      // react-docgen throws when a file has no components, which isn't a failure here
      if (err.message === 'No suitable component definition found.') {
        return { components: [] }
      }

      return { errored: true, components: [] }
    }
  }

  async codeGenSpec (codeGenCandidate: string, codeGenType: CodeGenType, componentName?: string, isDefault?: boolean): Promise<NexusGenUnions['GeneratedSpecResult']> {
    const project = this.ctx.currentProject

    assert(project, 'Cannot create spec without currentProject.')

    const codeGenPath = path.resolve(project, codeGenCandidate)

    if (!(await isInsideDirOnDisk(project, codeGenPath))) {
      throw new Error(`Cannot generate a spec outside of the project: ${codeGenCandidate}`)
    }

    // componentName is written into the generated spec as a JSX tag and an import binding
    if (componentName !== undefined && !/^[\p{ID_Start}$_][\p{ID_Continue}$\u200C\u200D]*$/u.test(componentName)) {
      throw new Error(`Invalid component name: ${componentName}`)
    }

    if (codeGenType === 'component' && !(await this.ctx.fs.pathExists(codeGenPath))) {
      throw new Error(`Cannot generate a spec for a component that does not exist: ${codeGenCandidate}`)
    }

    const { specPattern = [] } = await this.ctx.project.specPatterns()

    const newSpecCodeGenOptions = new SpecOptions({
      codeGenPath,
      codeGenType,
      framework: this.getWizardFrameworkFromConfig(),
      isDefaultSpecPattern: await this.ctx.project.getIsDefaultSpecPattern(),
      specPattern,
      currentProject: this.ctx.currentProject,
      specs: this.ctx.project.specs,
      componentName,
      isDefault,
    })

    const codeGenOptions = await newSpecCodeGenOptions.getCodeGenOptions()

    const codeGenResults = await codeGenerator(
      { templateDir: templates[codeGenOptions.templateKey], target: codeGenOptions.overrideCodeGenDir || path.parse(codeGenPath).dir },
      codeGenOptions,
    )

    if (!codeGenResults.files[0] || codeGenResults.failed[0]) {
      throw (codeGenResults.failed[0] || 'Unable to generate spec')
    }

    const [newSpec] = codeGenResults.files

    const cfg = await this.ctx.project.getConfig()

    if (cfg && this.ctx.currentProject) {
      const testingType = (codeGenType === 'component') ? 'component' : 'e2e'

      await this.ctx.actions.project.setSpecsFoundBySpecPattern({
        projectRoot: this.ctx.currentProject,
        testingType,
        specPattern: cfg.specPattern ?? [],
        configSpecPattern: cfg.specPattern ?? [],
        excludeSpecPattern: cfg.excludeSpecPattern,
        additionalIgnorePattern: cfg.additionalIgnorePattern,
      })
    }

    return {
      status: 'valid',
      file: { absolute: newSpec.file, contents: newSpec.content },
      description: 'Generated spec',
    }
  }

  get defaultE2EPath () {
    const projectRoot = this.ctx.currentProject

    assert(projectRoot, `Cannot create e2e directory without currentProject.`)

    return path.join(projectRoot, 'cypress', 'e2e')
  }

  async e2eExamples (): Promise<NexusGenObjects['ScaffoldedFile'][]> {
    const projectRoot = this.ctx.currentProject

    assert(projectRoot, `Cannot create spec without currentProject.`)

    const results = await codeGenerator(
      { templateDir: templates['e2eExamples'], target: this.defaultE2EPath },
      {},
    )

    if (results.failed.length) {
      throw new Error(`Failed generating files: ${results.failed.map((e) => `${e}`)}`)
    }

    return results.files.map(({ status, file, content }) => {
      return {
        status: (status === 'add' || status === 'overwrite') ? 'valid' : 'skipped',
        file: { absolute: file, contents: content },
        description: 'Generated spec',
      }
    })
  }

  getWizardFrameworkFromConfig (): Cypress.ResolvedComponentFrameworkDefinition | undefined {
    const config = this.ctx.lifecycleManager.loadedConfigFile

    // If devServer is a function, they are using a custom dev server.
    if (!config?.component?.devServer || typeof config?.component?.devServer === 'function') {
      return undefined
    }

    // @ts-expect-error - because of the conditional above, we know that devServer isn't a function
    return this.ctx.coreData.wizard.frameworks.find((framework) => framework.configFramework === config?.component?.devServer.framework)
  }
}

type ExportResolver = Map<string, ReactComponentDescriptor>

const isReactDocgenLiteralArgument = (node: any) => /Literal$/.test(node.type) || ['ObjectExpression', 'ArrayExpression', 'SpreadElement'].includes(node.type)

const isForwardRefCall = (node: any) => (node.callee.property ?? node.callee).name === 'forwardRef'

// `withRouter(connect(mapState)(Counter))` becomes `Counter`, choosing the argument the way
// react-docgen's resolveHOC does so the name matches the displayName it reports. react-docgen
// documents a forwardRef call itself rather than the component inside it.
function getWrappedComponentName (node: any): string | undefined {
  if (node.type === 'Identifier') {
    return node.name
  }

  if (node.type !== 'CallExpression' || !node.arguments.length || isForwardRefCall(node)) {
    return undefined
  }

  const args = node.arguments
  const componentArgument = args.length > 1 && isReactDocgenLiteralArgument(args[0]) ? args[args.length - 1] : args[0]

  return getWrappedComponentName(componentArgument)
}

function findAllWithLink (exportResolver: ExportResolver, reactDocgenResolvers: typeof import('react-docgen').builtinResolvers) {
  return (fileState: any) => {
    visit(fileState.ast, {
      visitExportNamedDeclaration: (path) => {
        const declaration = path.node.declaration

        if (declaration) {
          if ('id' in declaration && declaration.id) { // export function Foo () {}, export class Foo {}
            if ('name' in declaration.id) {
              exportResolver.set(declaration.id.name, { exportName: declaration.id.name, isDefault: false })
            }
          } else if (declaration.type === 'VariableDeclaration') { // export const Foo, Bar
            declaration.declarations.forEach((node) => {
              const id = 'name' in node ? node.name : (node.id.type === 'Identifier' ? node.id.name : undefined)

              if (id) {
                exportResolver.set(id, { exportName: id, isDefault: false })
              }
            })
          }
        } else { // export { Foo, Bar }
          path.node.specifiers?.forEach((node) => {
            if (!node.local?.name) {
              return
            }

            if (node.exported?.name === 'default') { // export { Foo as default }
              exportResolver.set(node.local.name, {
                exportName: node.local.name,
                isDefault: true,
              })
            } else {
              exportResolver.set(node.local.name, {
                exportName: node.exported.name,
                isDefault: false,
              })
            }
          })
        }

        return false
      },
      visitExportDefaultDeclaration: (path) => {
        const declaration: any = path.node.declaration
        const id = declaration.id?.name ?? getWrappedComponentName(declaration)

        if (id) { // export default Foo, export default connect(Foo)
          exportResolver.set(id, {
            exportName: id,
            isDefault: true,
          })
        } else { // export default () => {}, export default forwardRef(Foo)
          exportResolver.set('', {
            exportName: 'Component',
            isDefault: true,
          })
        }

        return false
      },
    })

    const exportedDefinitionsResolver = new reactDocgenResolvers.FindExportedDefinitionsResolver()

    return exportedDefinitionsResolver.resolve(fileState)
  }
}
