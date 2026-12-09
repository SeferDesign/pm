// An in-process HTTP client for the API tests, with the small part of supertest's chainable interface they use
// (`client(app).get(path).set(name, value).send(body)`, awaited for { status, headers, text, body }). Requests go straight
// into the Express app through light-my-request, with no sockets: no ports to run out of, no keep-alive connections that
// can reach the wrong app, and no server to start and close for every request.
import inject from 'light-my-request';

const methods = ['get', 'post', 'put', 'patch', 'delete', 'options'];

class TestRequest {
  constructor(app, method, url) {
    this.app = app;
    this.options = { method: method.toUpperCase(), url, headers: {} };
    this.parser = null;
  }

  set(name, value) {
    if (typeof name === 'object') for (const [key, val] of Object.entries(name)) this.options.headers[key.toLowerCase()] = val;
    else this.options.headers[name.toLowerCase()] = value;
    return this;
  }

  query(params) {
    const search = typeof params === 'string' ? params : new URLSearchParams(params).toString();
    this.options.url += `${this.options.url.includes('?') ? '&' : '?'}${search}`;
    return this;
  }

  send(data) {
    if (data !== null && typeof data === 'object' && !Buffer.isBuffer(data)) {
      this.options.payload = JSON.stringify(data);
      this.options.headers['content-type'] ??= 'application/json';
    } else {
      this.options.payload = data;
    }
    return this;
  }

  // Responses are already buffered; kept so a call written for supertest still works.
  buffer() {
    return this;
  }

  // Same contract as superagent's: `parse((res, callback) => ...)`, where `res` emits 'data' and 'end'.
  parse(parser) {
    this.parser = parser;
    return this;
  }

  async run() {
    const res = await inject(this.app, this.options);
    // Like superagent, always hand back Set-Cookie as a list, even when there is only one.
    const headers = { ...res.headers };
    if (headers['set-cookie'] !== undefined) headers['set-cookie'] = [].concat(headers['set-cookie']);
    const type = String(res.headers['content-type'] || '');
    let body = {};
    if (this.parser) {
      body = await new Promise((resolve, reject) => {
        const stream = { handlers: {}, on(event, handler) { this.handlers[event] = handler; return this; } };
        this.parser(stream, (error, parsed) => (error ? reject(error) : resolve(parsed)));
        stream.handlers.data?.(res.rawPayload);
        stream.handlers.end?.();
      });
    } else if (/json/.test(type) && res.payload) {
      body = JSON.parse(res.payload);
    }
    return { status: res.statusCode, headers, header: headers, text: res.payload, body };
  }

  then(resolve, reject) {
    return this.run().then(resolve, reject);
  }

  catch(reject) {
    return this.run().catch(reject);
  }
}

export function client(app) {
  return Object.fromEntries(methods.map((method) => [method, (url) => new TestRequest(app, method, url)]));
}
