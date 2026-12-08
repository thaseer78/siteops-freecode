#!/usr/bin/env node
import assert from 'node:assert/strict'
import { resolveApiBase } from '../src/lib/api-base.js'

assert.equal(resolveApiBase('http://api.example.com/api', true), '/api')
assert.equal(resolveApiBase('https://api.example.com/api', true), '/api')
assert.equal(resolveApiBase('http://127.0.0.1:8787/api/', false), 'http://127.0.0.1:8787/api')
assert.equal(resolveApiBase(undefined, false), '/api')

console.log('API base URL tests passed')
