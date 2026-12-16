# Contributing

This repository is the React Native client, part of RentGen: [macOS and Windows apps](https://rentgen.dev/download), SDKs for [React Native](https://rentgen.dev/docs/integrations/react-native), [iOS](https://rentgen.dev/docs/integrations/ios), [Android](https://rentgen.dev/docs/integrations/android) and [KMP](https://rentgen.dev/docs/integrations/kmp), and the [docs](https://rentgen.dev/docs/intro).

Every push and pull request runs CI, and a pull request is merged only when it is green.

## Check locally

You need Node 22.

```bash
npm ci
npm run typecheck
npm test
```

## Rules of thumb

- All parts speak one protocol, described in [the docs](https://rentgen.dev/docs/protocol). A change to a message needs matching pull requests in the other repositories and in the docs; link them to each other.
- Behaviour shared between SDKs, such as rule matching, has the same tests in each of them. Keep them in step.
- Add a test with every fix.
- No comments in code: name things so the code reads on its own.
- Keep one change per pull request and describe how you tested it.

## License

By contributing you agree that your work is released under the [RentGen SDK License](./LICENSE).
