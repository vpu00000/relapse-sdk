// SPDX-License-Identifier: GPL-3.0-or-later

import { lstat, mkdir, readdir } from "node:fs/promises";
import { join } from "node:path";
import {
  configDirectory, dataDirectory, profilePath as configurationPath,
  resolve as resolveConfiguration, writeProfile, type ConfigurationOptions,
} from "./configuration.js";
import { isValidName } from "./internal/profile-name.js";

export { isValidName } from "./internal/profile-name.js";

export type ProfileOptions = ConfigurationOptions;

export interface ProfileInfo {
  name: string;
  dataDir: string;
  configFile: string;
}

export interface ProfilePaths {
  dataDir: string;
  state: string;
  cookies: string;
  configFile: string;
}

function info(name: string, dataDir: string, options: ProfileOptions): ProfileInfo {
  return { name, dataDir, configFile: configurationPath(name, options) };
}

export async function paths(name: string, options: ProfileOptions = {}): Promise<ProfilePaths> {
  const configuration = await resolveConfiguration(name, options);
  return {
    dataDir: configuration.dataDir,
    state: join(configuration.dataDir, "state"),
    cookies: join(configuration.dataDir, "state", "app", "data", "sober", "cookies"),
    configFile: configurationPath(name, options),
  };
}

export async function get(name: string, options: ProfileOptions = {}): Promise<ProfileInfo> {
  const configFile = configurationPath(name, options);
  const configured = await lstat(configFile);
  if (!configured.isFile()) throw new Error("Profile configuration must be a regular file.");
  const configuration = await resolveConfiguration(name, options);
  return info(name, configuration.dataDir, options);
}

export async function list(options: ProfileOptions = {}): Promise<ProfileInfo[]> {
  const root = join(configDirectory(options), "profiles");
  const entries = await readdir(root, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  const names = entries.filter(entry => entry.isDirectory() && isValidName(entry.name))
    .map(entry => entry.name).sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
  const result: ProfileInfo[] = [];
  for (const name of names) {
    try {
      result.push(await get(name, options));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  return result;
}

export async function create(name: string, options: ProfileOptions = {}): Promise<ProfileInfo> {
  const configFile = configurationPath(name, options);
  const root = join(dataDirectory(options), "profiles");
  const dataDir = join(root, name);
  const configured = await lstat(configFile).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return undefined;
    throw error;
  });
  if (configured) throw new Error("Profile already exists.");
  await mkdir(root, { recursive: true, mode: 0o700 });
  if (!(await lstat(root)).isDirectory()) throw new Error("Profiles directory must not be a symlink.");
  await mkdir(dataDir, { mode: 0o700 });
  await writeProfile(name, { dataDir, override: {} }, options);
  return info(name, dataDir, options);
}
