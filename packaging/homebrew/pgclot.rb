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
  version "1.0.0"
  license "MIT"

  on_macos do
    depends_on arch: :arm64

    url "https://github.com/kovriyich/pgclot/releases/download/v1.0.0/pgclot-v1.0.0-macos-arm64.tar.gz"
    sha256 "b37a65c4dc1d76fd18dba7b745416207c215f9a30582fc51bb29bb6ed15386c1"
  end

  on_linux do
    on_intel do
      url "https://github.com/kovriyich/pgclot/releases/download/v1.0.0/pgclot-v1.0.0-linux-x86_64.tar.gz"
      sha256 "ed45628a8d5537d919fb722639383f03483965e3c9e8ca7bb19d496e2ffba772"
    end

    on_arm do
      url "https://github.com/kovriyich/pgclot/releases/download/v1.0.0/pgclot-v1.0.0-linux-arm64.tar.gz"
      sha256 "c719482821ad6d067010bfb08b9d86fd6f18d6bbbd0c858547164e55863f86b4"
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
