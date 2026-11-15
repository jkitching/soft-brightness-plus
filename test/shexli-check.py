#!/usr/bin/env python3
# Runs shexli (the checker extensions.gnome.org runs on uploads) on a zip
# and exits non-zero if it reports any error not listed with --ignore.
# shexli itself always exits 0.

import argparse
import json
import subprocess
import sys

parser = argparse.ArgumentParser()
parser.add_argument('--shexli', default='shexli')
parser.add_argument('--ignore', action='append', default=[],
                    help='rule id whose errors are reported but not fatal')
parser.add_argument('zip')
args = parser.parse_args()

subprocess.run([args.shexli, args.zip], check=True)

report = subprocess.run([args.shexli, '--format', 'json', args.zip],
                        check=True, capture_output=True, text=True)
errors = [f['rule_id'] for f in json.loads(report.stdout)['findings']
          if f['severity'] == 'error' and f['rule_id'] not in args.ignore]
if errors:
    sys.exit(f'shexli errors: {", ".join(errors)}')
