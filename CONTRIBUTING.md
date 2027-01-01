# Contributing

Thanks for taking an interest in pgclot. Bug reports and ideas are the best way to help.

## Pull requests are turned off

This repository doesn't take external pull requests. You're welcome to read the code, run it, fork it, and change it under the [MIT license](LICENSE). If you've found a fix, describe it in an issue.

## Report a bug or share an idea

[Open an issue](https://github.com/kovriyich/pgclot/issues/new/choose) and pick the bug report or feature request form.

Issues are public. Never paste unredacted production SQL, database credentials, DSNs, or raw plans. Strip identifiers and literals first:

```bash
pgclot analyze plan.json --redact-all --format json
```

## Build and test locally

pgclot targets Blood `v0.0.30` (`python3` and `node` are also needed to run `scripts/guardrails.sh`). See [Build from source](README.md#build-from-source) for toolchain installation, then run:

```bash
blood pkg fetch
blood build --opt 3 --lto full
blood check
./scripts/guardrails.sh ./pgclot
blood test
```
