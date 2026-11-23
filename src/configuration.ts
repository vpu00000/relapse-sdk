// SPDX-License-Identifier: GPL-3.0-or-later

import { readFile, mkdir, rename, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { isValidName } from "./internal/profile-name.js";
import { isRecord } from "./internal/json.js";

export interface ConfigurationOptions {
  homeDirectory?: string;
  configHome?: string;
  dataHome?: string;
}

export type ConfigurationObject = Record<string, unknown>;

export interface GlobalConfiguration extends ConfigurationObject {
  defaultProfile?: string;
  workspace?: string;
  autoexec?: string;
  autolaunch?: readonly string[] | null;
}

export interface ConfigurationOverrides extends ConfigurationObject {
  workspace?: string;
  autoexec?: string;
  autolaunch?: readonly string[] | null;
}

export interface ProfileConfiguration extends ConfigurationObject {
  dataDir?: string;
  override?: ConfigurationOverrides;
}

export interface ResolvedConfiguration {
  profile: string;
  dataDir: string;
  workspace: string;
  autoexec: string;
  autolaunch: string[] | null;
  environment: Record<string, string>;
}

export function configDirectory(options: ConfigurationOptions = {}): string {
  const home = options.homeDirectory ?? process.env.HOME ?? homedir();
  if (!isAbsolute(home)) throw new TypeError("homeDirectory must be an absolute path.");
  const configured = options.configHome ?? process.env.XDG_CONFIG_HOME;
  const root = configured ? configured : join(home, ".config");
  if (!isAbsolute(root)) throw new TypeError("configHome must be an absolute path.");
  return join(root, "relapse");
}

export function dataDirectory(options: ConfigurationOptions = {}): string {
  const home = options.homeDirectory ?? process.env.HOME ?? homedir();
  if (!isAbsolute(home)) throw new TypeError("homeDirectory must be an absolute path.");
  const configured = options.dataHome ?? process.env.XDG_DATA_HOME;
  const root = configured ? configured : join(home, ".local", "share");
  if (!isAbsolute(root)) throw new TypeError("dataHome must be an absolute path.");
  return join(root, "relapse");
}

export function globalPath(options: ConfigurationOptions = {}): string {
  return join(configDirectory(options), "config.json");
}

export function profilePath(name: string, options: ConfigurationOptions = {}): string {
  if (!isValidName(name)) throw new TypeError("Invalid profile name.");
  return join(configDirectory(options), "profiles", name, "config.json");
}

function stripComments(text: string): string {
  let result = "";
  let quoted = false;
  let escaped = false;
  let lineComment = false;
  let blockComment = false;
  for (let index = 0; index < text.length; index++) {
    const character = text[index]!;
    const next = text[index + 1];
    if (lineComment) {
      if (character === "\n") {
        result += character;
        lineComment = false;
      } else result += " ";
    } else if (blockComment) {
      if (character === "*" && next === "/") {
        result += "  ";
        index++;
        blockComment = false;
      } else result += character === "\n" ? "\n" : " ";
    } else if (quoted) {
      result += character;
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === '"') quoted = false;
    } else if (character === '"') {
      result += character;
      quoted = true;
    } else if (character === "/" && next === "/") {
      result += "  ";
      index++;
      lineComment = true;
    } else if (character === "/" && next === "*") {
      result += "  ";
      index++;
      blockComment = true;
    } else result += character;
  }
  return result;
}

async function readObject(path: string): Promise<ConfigurationObject> {
  const text = await readFile(path, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return undefined;
    throw error;
  });
  if (text === undefined) return {};
  if (Buffer.byteLength(text) > 1024 * 1024 || text.includes("\0")) {
    throw new Error("Configuration must be UTF-8 JSON smaller than 1 MiB.");
  }
  const value: unknown = JSON.parse(stripComments(text));
  if (!isRecord(value)) throw new TypeError("Relapse configuration must be a JSON object.");
  return value as ConfigurationObject;
}

async function writeObject(path: string, value: ConfigurationObject): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = `${path}.tmp.${process.pid}.${Date.now()}`;
  try {
    await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, {
      encoding: "utf8", flag: "wx", mode: 0o600,
    });
    await rename(temporary, path);
  } finally {
    await unlink(temporary).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    });
  }
}

function validatePath(value: unknown, key: string): void {
  if (value !== undefined && (typeof value !== "string" || !value || !isAbsolute(value))) {
    throw new TypeError(`${key} must be an absolute path.`);
  }
}

function validateAutolaunch(value: unknown): asserts value is readonly string[] | null | undefined {
  if (value === undefined || value === null) return;
  if (!Array.isArray(value) || !value.length || value.some(argument => typeof argument !== "string") || !value[0]) {
    throw new TypeError("autolaunch must be null or a nonempty string array.");
  }
}

function validateGlobal(configuration: GlobalConfiguration): void {
  if (configuration.defaultProfile !== undefined && !isValidName(configuration.defaultProfile)) {
    throw new TypeError("defaultProfile must be a valid profile name.");
  }
  validatePath(configuration.workspace, "workspace");
  validatePath(configuration.autoexec, "autoexec");
  validateAutolaunch(configuration.autolaunch);
}

function validateProfile(configuration: ProfileConfiguration): void {
  validatePath(configuration.dataDir, "dataDir");
  if (configuration.override !== undefined) {
    if (!isRecord(configuration.override)) throw new TypeError("Profile override must be an object.");
    validatePath(configuration.override.workspace, "override.workspace");
    validatePath(configuration.override.autoexec, "override.autoexec");
    validateAutolaunch(configuration.override.autolaunch);
  }
}

export async function readGlobal(options: ConfigurationOptions = {}): Promise<GlobalConfiguration> {
  return await readObject(globalPath(options)) as GlobalConfiguration;
}

export async function readProfile(name: string, options: ConfigurationOptions = {}): Promise<ProfileConfiguration> {
  return await readObject(profilePath(name, options)) as ProfileConfiguration;
}

export async function writeGlobal(
  configuration: GlobalConfiguration, options: ConfigurationOptions = {},
): Promise<void> {
  if (!isRecord(configuration)) throw new TypeError("Global configuration must be an object.");
  validateGlobal(configuration);
  await writeObject(globalPath(options), configuration);
}

export async function writeProfile(
  name: string, configuration: ProfileConfiguration, options: ConfigurationOptions = {},
): Promise<void> {
  if (!isValidName(name)) throw new TypeError("Invalid profile name.");
  if (!isRecord(configuration)) throw new TypeError("Profile configuration must be an object.");
  validateProfile(configuration);
  await writeObject(profilePath(name, options), configuration);
}

function merge(target: ConfigurationObject, overrides: ConfigurationOverrides): ConfigurationObject {
  for (const [key, value] of Object.entries(overrides)) {
    const current = target[key];
    target[key] = isRecord(current) && isRecord(value)
      ? merge({ ...current }, value as ConfigurationOverrides)
      : value;
  }
  return target;
}

function resolvedPath(object: ConfigurationObject, key: string, fallback: string): string {
  const value = object[key];
  if (value === undefined) return fallback;
  validatePath(value, key);
  return value as string;
}

function environmentName(path: string): string {
  let name = "RELAPSE_";
  for (const character of path) {
    if (character === "." || character === "-") name += "_";
    else if (/[a-zA-Z0-9_]/u.test(character)) name += character.toUpperCase();
    else throw new TypeError(`Executor configuration key has unsupported characters: ${path}`);
  }
  return name;
}

function flatten(object: ConfigurationObject, prefix: string, environment: Record<string, string>): void {
  for (const [key, value] of Object.entries(object)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (isRecord(value)) {
      flatten(value as ConfigurationObject, path, environment);
      continue;
    }
    let encoded: string;
    if (typeof value === "boolean") encoded = value ? "1" : "0";
    else if (typeof value === "string") encoded = value;
    else if (typeof value === "number" && Number.isFinite(value)) encoded = JSON.stringify(value);
    else throw new TypeError(`Executor configuration values must be scalar: ${path}`);
    environment[environmentName(path)] = encoded;
  }
}

export async function resolve(
  requestedProfile?: string, options: ConfigurationOptions = {},
): Promise<ResolvedConfiguration> {
  const [global, profileConfiguration] = await Promise.all([readGlobal(options),
    requestedProfile ? readProfile(requestedProfile, options) : undefined]);
  let profile = requestedProfile;
  if (!profile) {
    const selected = global.defaultProfile === undefined ? "Default" : global.defaultProfile;
    if (typeof selected !== "string") throw new TypeError("defaultProfile must be a string.");
    profile = selected;
  }
  if (!isValidName(profile)) throw new TypeError("Invalid profile name.");
  const selectedConfiguration = requestedProfile ? profileConfiguration! : await readProfile(profile, options);
  const overrides = selectedConfiguration.override === undefined ? {} : selectedConfiguration.override;
  if (!isRecord(overrides)) throw new TypeError("Profile override must be an object.");
  const defaultDataDir = join(dataDirectory(options), "profiles", profile);
  const dataDir = selectedConfiguration.dataDir === undefined ? defaultDataDir : selectedConfiguration.dataDir;
  validatePath(dataDir, "dataDir");
  const merged = merge({ ...global }, overrides);
  delete merged.defaultProfile;
  const workspace = resolvedPath(merged, "workspace", join(dataDirectory(options), "workspace"));
  const autoexec = resolvedPath(merged, "autoexec", join(configDirectory(options), "autoexec"));
  const command = merged.autolaunch;
  validateAutolaunch(command);
  const autolaunch = command ? Array.from(command) : null;
  delete merged.workspace;
  delete merged.autoexec;
  delete merged.dataDir;
  delete merged.autolaunch;
  const environment: Record<string, string> = {};
  flatten(merged, "", environment);
  return { profile, dataDir: dataDir as string, workspace, autoexec, autolaunch, environment };
}
