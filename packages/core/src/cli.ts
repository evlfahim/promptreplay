#!/usr/bin/env node
import { smoke } from "./index.js";

const r = smoke();
console.log(`prompt-replay v${r.version}: ${r.message}`);
