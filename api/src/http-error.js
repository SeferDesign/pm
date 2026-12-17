// The error a route answers with: its status and message. Anything thrown with a `status` is answered the same way (see app.js).
export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const fail = (status, message) => { throw new HttpError(status, message); };

/** A 400: the input is wrong. */
export const badRequest = (message) => fail(400, message);
