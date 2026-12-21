// Test-only Linux power readings; demo mode does not import this fixture itself.
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
const sys = '/sys/class/power_supply';
const list = fs.readdir, read = fs.readFile;
fs.readdir = async (path, ...rest) => path === sys ? (process.env.PLUG_BATTERY === 'none' ? [] : ['BAT0']) : list(path, ...rest);
fs.readFile = async (path, ...rest) => {
  if (!String(path).startsWith(`${sys}/`)) return read(path, ...rest);
  return { type: 'Battery', status: 'Discharging', capacity: process.env.PLUG_BATTERY }[path.split('/').at(-1)];
};
syncBuiltinESMExports();
