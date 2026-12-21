/**
 * Module manager for installing, uninstalling, and managing Odoo modules
 *
 * Provides methods for managing Odoo addons/modules through the ir.module.module API
 *
 * @see https://github.com/odoo/odoo/blob/17.0/odoo/addons/base/models/ir_module.py
 */

import debug from 'debug';
import type { ServiceClient } from '../../client/types';
import type { Domain } from '../../rpc/types';
import {
  inspectModulePrerequisites,
  type ModuleInspectionOptions,
  type ModulePrerequisiteInspection,
} from './inspection';

import {
  type ModuleOperationOptions,
  type ModuleOperationResult,
  performModuleOperation,
} from './lifecycle';
import type { ModuleInfo, ModuleListOptions } from './module-types';

export type { ModuleInfo, ModuleListOptions } from './module-types';

const log = debug('odoo-client:module-manager');

/**
 * Manager for Odoo module operations
 *
 * Handles installation, uninstallation, upgrades, and listing of Odoo modules.
 */
export class ModuleManager {
  private client: ServiceClient;

  constructor(client: ServiceClient) {
    this.client = client;
  }

  /** Read registered addon states and transitive dependency facts without mutations. */
  inspectPrerequisites(
    moduleNames: readonly string[],
    options: ModuleInspectionOptions = {},
  ): Promise<ModulePrerequisiteInspection> {
    return inspectModulePrerequisites(this.client, moduleNames, options);
  }

  private _catalogRevision = 0;

  /** Conservative local invalidation signal; compare in finally after lifecycle calls. */
  get catalogRevision(): number {
    return this._catalogRevision;
  }

  /**
   * Install the module and verify its dependencies after Odoo resolves them.
   * Already installed modules are verified no-ops.
   * @see atlas:base/modules-install-lifecycle
   */
  installModule(
    moduleName: string,
    options: ModuleOperationOptions = {},
  ): Promise<ModuleOperationResult> {
    return performModuleOperation(this.client, 'install', moduleName, options, () => {
      this._catalogRevision++;
    });
  }

  /**
   * Uninstall a module by name
   *
   * Uses button_immediate_uninstall method from ir.module.module model.
   * Dependents may be scheduled for removal by the server.
   *
   * An already-uninstalled visible module returns its id, name and state without a call.
   * Missing modules, other initial states and unreadable post-operation rows throw.
   * After dispatch, returns id, name, state, shortdesc, summary, installed_version
   * and application. Unlike install/upgrade, this method has no retry loop.
   *
   * @param moduleName - Technical name of the module
   * @returns Module info after uninstallation
   *
   * @see https://github.com/odoo/odoo/blob/17.0/odoo/addons/base/models/ir_module.py#L550
   *
   * @example
   * ```typescript
   * await moduleManager.uninstallModule('project');
   * ```
   * @see atlas:base/modules-uninstall-lifecycle
   */
  async uninstallModule(moduleName: string): Promise<ModuleInfo> {
    log('Uninstalling module: %s', moduleName);

    // Find the module
    const modules = await this.client.searchRead<ModuleInfo>(
      'ir.module.module',
      [['name', '=', moduleName]],
      { fields: ['id', 'name', 'state'], limit: 1 },
    );

    const module = modules[0];
    if (!module) {
      throw new Error(`Module '${moduleName}' not found`);
    }

    if (module.state === 'uninstalled') {
      log('Module %s is already uninstalled', moduleName);
      return module;
    }

    if (module.state !== 'installed') {
      throw new Error(
        `Module '${moduleName}' cannot be uninstalled (current state: ${module.state})`,
      );
    }

    // Uninstall the module using button_immediate_uninstall
    log('Calling button_immediate_uninstall for module %s (id: %d)', moduleName, module.id);
    await this.client.call('ir.module.module', 'button_immediate_uninstall', [[module.id]]);

    // Fetch updated module info
    const [updatedModule] = await this.client.searchRead<ModuleInfo>(
      'ir.module.module',
      [['id', '=', module.id]],
      {
        fields: ['id', 'name', 'state', 'shortdesc', 'summary', 'installed_version', 'application'],
      },
    );

    if (!updatedModule) throw new Error(`Module '${moduleName}' not readable after uninstall`);
    log('Module %s uninstalled successfully (state: %s)', moduleName, updatedModule.state);
    return updatedModule;
  }

  /** Explicit upgrade with fresh dependency postconditions. */
  upgradeModule(
    moduleName: string,
    options: ModuleOperationOptions = {},
  ): Promise<ModuleOperationResult> {
    return performModuleOperation(this.client, 'upgrade', moduleName, options, () => {
      this._catalogRevision++;
    });
  }

  /**
   * List visible modules, filtering by state and application with limit/offset pagination.
   * Returns identity, state, descriptions, author, website, versions, license,
   * application and category metadata; description is reserved for getModuleInfo.
   *
   * @param options - Filtering and pagination options
   * @returns Array of module information
   *
   * @example
   * ```typescript
   * // List all installed modules
   * const installed = await moduleManager.listModules({ state: 'installed' });
   *
   * // List all applications
   * const apps = await moduleManager.listModules({ application: true });
   * ```
   * @see atlas:base/modules-list-installed
   */
  async listModules(options: ModuleListOptions = {}): Promise<ModuleInfo[]> {
    log('Listing modules with options: %o', options);

    const domain: Domain = [];

    if (options.state) {
      domain.push(['state', '=', options.state]);
    }

    if (options.application !== undefined) {
      domain.push(['application', '=', options.application]);
    }

    const searchOptions: {
      fields: string[];
      limit?: number;
      offset?: number;
    } = {
      fields: [
        'id',
        'name',
        'state',
        'shortdesc',
        'summary',
        'author',
        'website',
        'installed_version',
        'latest_version',
        'license',
        'application',
        'category_id',
      ],
    };

    if (options.limit !== undefined) {
      searchOptions.limit = options.limit;
    }

    if (options.offset !== undefined) {
      searchOptions.offset = options.offset;
    }

    const modules = await this.client.searchRead<ModuleInfo>(
      'ir.module.module',
      domain,
      searchOptions,
    );

    log('Found %d modules', modules.length);
    return modules;
  }

  /**
   * Get the first visible technical-name match, including description and list metadata.
   * Throws when no visible match exists; this does not prove the addon is absent.
   *
   * @param moduleName - Technical name of the module
   * @returns Detailed module information
   *
   * @example
   * ```typescript
   * const info = await moduleManager.getModuleInfo('project');
   * console.log(info.description);
   * ```
   * @see atlas:base/modules-check-installed
   */
  async getModuleInfo(moduleName: string): Promise<ModuleInfo> {
    log('Getting info for module: %s', moduleName);

    const modules = await this.client.searchRead<ModuleInfo>(
      'ir.module.module',
      [['name', '=', moduleName]],
      {
        fields: [
          'id',
          'name',
          'state',
          'shortdesc',
          'summary',
          'description',
          'author',
          'website',
          'installed_version',
          'latest_version',
          'license',
          'application',
          'category_id',
        ],
        limit: 1,
      },
    );

    const module = modules[0];
    if (!module) {
      throw new Error(`Module '${moduleName}' not found`);
    }

    return module;
  }

  /**
   * Check for a visible technical-name match in the installed state.
   * Returns false when no such match is visible.
   *
   * @param moduleName - Technical name of the module
   * @returns True if module is installed
   *
   * @example
   * ```typescript
   * if (await moduleManager.isModuleInstalled('project')) {
   *   console.log('Project module is installed');
   * }
   * ```
   * @see atlas:base/modules-check-installed
   */
  async isModuleInstalled(moduleName: string): Promise<boolean> {
    log('Checking if module is installed: %s', moduleName);

    const modules = await this.client.searchRead<ModuleInfo>(
      'ir.module.module',
      [
        ['name', '=', moduleName],
        ['state', '=', 'installed'],
      ],
      { fields: ['id'], limit: 1 },
    );

    return modules.length > 0;
  }
}
