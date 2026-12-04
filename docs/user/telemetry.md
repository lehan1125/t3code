# Product usage data and diagnostics

When a collector is configured, T3 Code can send product usage events and relay connection traces. These exclude prompts, responses, file contents, and credentials. An [agent feedback](#agent-feedback) card can include conversation text if you approve it.

## Product usage events

The server sends usage events to the configured collector when an analytics key is present. Events use a hashed random installation ID, a hashed T3 Connect account ID when signed in, and hashed client device IDs. Events include the provider, catalog model name, reasoning effort, permission mode, turn and request outcomes, duration, release channel, and token counts. Models outside the catalog appear as custom models of their provider. The self-hosted collector stores accepted events in SQLite.

## Disable telemetry

- **Server / CLI**: Set `T3CODE_TELEMETRY_ENABLED=false` or `DO_NOT_TRACK=1` before starting (`DO_NOT_TRACK=1` takes precedence). CI environments (`CI`, `GITHUB_ACTIONS`, `GITLAB_CI`, `JENKINS_URL`) disable telemetry by default unless `T3CODE_TELEMETRY_ENABLED=true`.
- **Desktop app**: Export `T3CODE_TELEMETRY_ENABLED=false` or `DO_NOT_TRACK=1` in your shell profile (macOS/Linux) or user environment variables (Windows) and restart.
- **Managed policy**: Administrators can set `"telemetry": false` in [managed policy](./managed-policy.md#other-capabilities) for servers and desktop apps.
- **Mobile app**: Toggle **Send crash reports** and **Send connection traces** separately in **Settings → About T3 Code → Diagnostics**.

## Relay connection diagnostics

When configured, T3 Code sends connection timings, request paths, environment and thread IDs, and error types to the collector. Traces exclude machine addresses, query strings, log lines, and stack frames. The collector address is separate from the T3 Connect relay address. Server relay tracing follows the opt-outs above and also stops when `T3CODE_OTEL_SDK_DISABLED` or `OTEL_SDK_DISABLED` disables OpenTelemetry export. The hosted web app and mobile clients use their own tracing settings.

## Mobile app diagnostics

Mobile builds send enabled crash reports and startup diagnostics directly to the configured collector. Crash reports include error messages, stack traces, the app version, device model, OS version, and a random installation ID. An error message can quote a value the app was handling. Connection traces carry a separate session ID.

## Agent feedback

Optional tool for agents to report T3 Code bugs or missing capabilities. Configure in **Settings → Labs → Agent feedback**:

- **Off** (default): Feedback tools and `t3 feedback` are disabled.
- **When I ask**: Agents submit a report only when you ask, shown as an interactive approval card before anything leaves your machine.
- **Automatic**: Also sends minimal automated reports (problem kind + tool/command name only—no text or conversation) when an agent hits a T3 tool failure; enables `t3 feedback` CLI reporting (up to 10/hour).

Approval cards show exact payloads (expected/actual/workaround, turn outline with no text, and optional **Include the conversation** up to 16 KB). File paths, usernames, hostnames, git remotes, and secret-like strings are scrubbed before saving, and reports use one-off random IDs. Inspect local reports with `t3 feedback list [--json]`.

## Agent activity for mobile notifications

**Settings → Sharing & access → Publish agent activity** sends project/thread titles, model names, and turn status to the T3 Connect relay for [mobile notifications and live activities](./mobile-notifications.md). This is independent of telemetry—turn it off directly on the host if you don't want it.

## Export diagnostics to your own OpenTelemetry receiver

Open **Settings → Maintenance → Diagnostics** (per environment) and enter OTLP HTTP endpoints (e.g. `http://localhost:4318/v1/traces`), save, and restart the server. Use **Test** to verify connectivity.

`T3CODE_OTLP_*_URL` and standard `OTEL_EXPORTER_OTLP_*` env vars override saved settings (use `T3CODE_OTLP_HEADERS` / `T3CODE_OTLP_PROTOCOL=http/protobuf` or the standard `OTEL_EXPORTER_OTLP_*` equivalents for auth and protobuf).

See [Self-hosted telemetry setup](../operations/self-hosted-telemetry.md) for collector and build configuration.
