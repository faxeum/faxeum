# Security

Faxeum runs entirely in your browser. Nothing you paste is sent anywhere, and the page is built to keep it that
way: its Content Security Policy blocks every fetch, upload, beacon and socket and every outside script, image and
font, and a meter on the page counts any attempt, WebRTC included, from the moment the page has loaded.

## Reporting a vulnerability

Report it privately on GitHub: open this repository's **Security** tab and choose **Report a vulnerability**.
Please keep the details out of public issues. If that button is missing, send a direct message to
[@faxeum on X](https://x.com/faxeum) asking for a private contact.

We most want to hear about:

- any way pasted text, a finding or a fact can leave the page, including a request the meter does not count;
- a secret that the key finder shows unmasked, or that ends up in the parsed facts;
- a weakness in the headers, which are generated from `src/engine/policy.ts` into `public/_headers`.

Include the browser and its version, the steps, and a sample built only from public test vectors and
obviously fake keys. Never send a real seed phrase or key, including one you no longer use.

Only the live site and the `main` branch are supported.
