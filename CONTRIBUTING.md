# Contributing

This repository is the React Native client, part of RentGen: [macOS app](https://github.com/gennadysx/rentgen-macos), [Windows app](https://github.com/gennadysx/rentgen-windows), SDKs for [React Native](https://github.com/gennadysx/rentgen-react-native), [iOS](https://github.com/gennadysx/rentgen-ios), [Android](https://github.com/gennadysx/rentgen-android) and [KMP](https://github.com/gennadysx/rentgen-kmp), and the [docs](https://github.com/gennadysx/rentgen-docs).

Every push and pull request runs CI, and a pull request is merged only when it is green.

## Check locally

You need Node 22.

```bash
npm ci
npm run typecheck
npm test
```

## Rules of thumb

- All parts speak one protocol, described in [the docs](https://github.com/gennadysx/rentgen-docs/blob/main/docs/protocol.md). A change to a message needs matching pull requests in the other repositories and in the docs; link them to each other.
- Behaviour shared between SDKs, such as rule matching, has the same tests in each of them. Keep them in step.
- Add a test with every fix.
- No comments in code: name things so the code reads on its own.
- Keep one change per pull request and describe how you tested it.

## License

By contributing you agree that your work is released under the [RentGen SDK License](./LICENSE).
