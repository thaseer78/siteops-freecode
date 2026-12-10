import { EventEmitter } from 'node:events'
import http from 'node:http'
import https from 'node:https'
import { Readable } from 'node:stream'

export function mockAuditTargetHttp(handler, onRequest = () => {}) {
  const originalHttpRequest = http.request
  const originalHttpsRequest = https.request

  function mockRequest(input, options, callback) {
    const target = new URL(input)
    const request = new EventEmitter()
    request.destroy = (error) => {
      if (error) request.emit('error', error)
      return request
    }
    request.end = () => {
      void (async () => {
        try {
          if (options.agent !== false || typeof options.lookup !== 'function') {
            throw new Error('Audit target requests must use a one-off agent and pinned DNS lookup.')
          }
          if (target.protocol === 'https:' && options.servername !== target.hostname) {
            throw new Error('HTTPS audit requests must preserve the target hostname for TLS.')
          }
          if (options.headers?.host !== target.host) {
            throw new Error('Audit requests must preserve the target Host header.')
          }
          const addresses = await new Promise((resolve, reject) => {
            options.lookup(target.hostname, { all: true }, (error, records) => {
              if (error) reject(error)
              else resolve(records)
            })
          })
          if (!addresses.length) throw new Error('No pinned DNS addresses were supplied.')
          onRequest({ target, method: options.method, addresses, servername: options.servername })
          const result = handler(target, options.method)
          const response = new Readable({ read() {} })
          response.statusCode = result.status
          response.headers = result.headers || {}
          response.push(null)
          callback(response)
        } catch (error) {
          request.emit('error', error)
        }
      })()
      return request
    }
    return request
  }

  http.request = mockRequest
  https.request = mockRequest
  return () => {
    http.request = originalHttpRequest
    https.request = originalHttpsRequest
  }
}
