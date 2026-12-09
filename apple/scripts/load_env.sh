#!/usr/bin/env bash

# Reads DEVICE_ID and SIMULATOR_ID from a .env file without executing it. Values already set in the environment win.
# DEVICE_ID may list several comma-separated identifiers.
load_device_env() {
  local config_path="$1"
  local line=""
  local line_number=0
  local key=""
  local value=""
  local seen=" "
  DEVICE_ID="${DEVICE_ID:-}"
  SIMULATOR_ID="${SIMULATOR_ID:-}"

  [[ -f "$config_path" ]] || return 0

  while IFS= read -r line || [[ -n "$line" ]]; do
    line_number=$((line_number + 1))
    line="${line%$'\r'}"
    if [[ "$line" =~ ^[[:space:]]*$ || "$line" =~ ^[[:space:]]*# ]]; then
      continue
    fi
    if [[ "$line" =~ ^(DEVICE_ID|SIMULATOR_ID)=([[:xdigit:],-]*)$ ]]; then
      key="${BASH_REMATCH[1]}"
      value="${BASH_REMATCH[2]}"
      [[ "$seen" == *" $key "* ]] && continue
      seen+="$key "
      if [[ -z "${!key}" ]]; then
        printf -v "$key" '%s' "$value"
      fi
    else
      echo "Invalid .env line $line_number. Use unquoted DEVICE_ID and/or SIMULATOR_ID assignments, with optional comments." >&2
      return 1
    fi
  done < "$config_path"
}
