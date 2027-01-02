# Homebrew formula for the `kovriyich/homebrew-tap` repository (`Formula/pgclot.rb`).
#
# Release checklist:
#   1. Build and package all three targets (`macos-arm64`, `linux-x86_64`, `linux-arm64`)
#      with `./scripts/package-release.sh --tag vX.Y.Z` and publish the GitHub Release.
#   2. Copy this file to `kovriyich/homebrew-tap/Formula/pgclot.rb`.
#   3. Update `version`, the release tags in each `url`, and each `sha256` from
#      `dist/SHA256SUMS.txt`.

class Pgclot < Formula
  desc "Local PostgreSQL EXPLAIN plan analyzer for CLI, TUI, HTML, and AI agents"
  homepage "https://github.com/kovriyich/pgclot"
  version "2.1.0"
  license "MIT"

  on_macos do
    depends_on arch: :arm64

    url "https://github.com/kovriyich/pgclot/releases/download/v2.1.0/pgclot-v2.1.0-macos-arm64.tar.gz"
    sha256 "3e5caab83bacf679cf6822940ee9a4e4d79457e78bd80e1b991e600702f8fc2a"
  end

  on_linux do
    on_intel do
      url "https://github.com/kovriyich/pgclot/releases/download/v2.1.0/pgclot-v2.1.0-linux-x86_64.tar.gz"
      sha256 "869763453b9fe5a1b79c15d2ee7e8f6bd5cf10e48ddce4718db4c20530443704"
    end

    on_arm do
      url "https://github.com/kovriyich/pgclot/releases/download/v2.1.0/pgclot-v2.1.0-linux-arm64.tar.gz"
      sha256 "d1d30df3a0a3f5b92fb804603293ca52d535e292c88eae7aae9c914b02e011cf"
    end
  end

  def install
    bin.install "pgclot"
  end

  def caveats
    <<~EOS
      On macOS Apple Silicon, pgclot is distributed with an ad-hoc linker signature.
      If Gatekeeper blocks execution, clear the quarantine attribute:
        xattr -cr #{opt_bin}/pgclot
    EOS
  end

  test do
    assert_match version.to_s, shell_output("#{bin}/pgclot --version")

    plan = testpath/"plan.json"
    plan.write <<~JSON
      [
        {
          "Plan": {
            "Node Type": "Seq Scan",
            "Relation Name": "orders",
            "Schema": "public",
            "Alias": "orders",
            "Startup Cost": 0.0,
            "Total Cost": 12.5,
            "Plan Rows": 100,
            "Plan Width": 16,
            "Actual Startup Time": 0.01,
            "Actual Total Time": 1.25,
            "Actual Rows": 100,
            "Actual Loops": 1,
            "Shared Hit Blocks": 4,
            "Shared Read Blocks": 0
          },
          "Planning Time": 0.1,
          "Execution Time": 1.3
        }
      ]
    JSON

    output = shell_output("#{bin}/pgclot analyze #{plan} --format json")
    assert_match '"schema_version":"1.0"', output
    assert_match '"node_type":"Seq Scan"', output
  end
end
