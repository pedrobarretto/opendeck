# OpenDeck

This is a public repository. Keep it usable with synthetic data on a clean machine.

- Keep personal profiles, custom integrations for individual users, runtime data, and secrets outside the checkout. Use the OS credential store for credentials.
- Use fictional identifiers and generated examples in tests, docs, previews, and screenshots. Never embed a real profile, calendar entry, account, private endpoint, or absolute home path.
- Keep optional integrations independent. Missing permission, stale data, and an empty result are distinct states.
- Preserve native key assignments. Use a separate test profile for hardware checks. Never overwrite a user's existing layout.
- Use functional TypeScript, inferred types, and explicit validation at external boundaries. Avoid classes and `any`.
- Test behavior with focused fixtures. Keep live actions out of automated tests.
- Review staged files and generated assets for private data before committing.
