import claude from "./claude.js";
import codex from "./codex.js";
import agy from "./agy.js";
import { API_PROVIDERS } from "./api.js";

export const PROVIDERS = [claude, codex, agy, ...API_PROVIDERS];
