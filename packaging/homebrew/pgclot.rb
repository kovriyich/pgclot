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
  version "2.0.2"
  license "MIT"

  on_macos do
    depends_on arch: :arm64

    url "https://github.com/kovriyich/pgclot/releases/download/v2.0.2/pgclot-v2.0.2-macos-arm64.tar.gz"
    sha256 "6e5a1147ec637e7c005275f13caa8e246d5c4802ed1828280277f541c8eee606"
  end

  on_linux do
    on_intel do
      url "https://github.com/kovriyich/pgclot/releases/download/v2.0.2/pgclot-v2.0.2-linux-x86_64.tar.gz"
      sha256 "93e0c6d05bcb00f81a6120d393d6f5ffe10e141f58ad1fe9c172005cc9ce2dc6"
    end

    on_arm do
      url "https://github.com/kovriyich/pgclot/releases/download/v2.0.2/pgclot-v2.0.2-linux-arm64.tar.gz"
      sha256 "6fd04a9b8297d42b9336eccb6544c501679cc2aafd38253c0b2b26ea8f41f203"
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
