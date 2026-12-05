// Checkout.com event envelopes are small JSON documents. Bounding the request
// before signature work prevents an unauthenticated caller from turning this
// public webhook into an unbounded allocation / hashing endpoint.
export const MAX_CHECKOUT_WEBHOOK_BYTES = 256 * 1024;
