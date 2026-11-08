#requires -Version 5.1
[CmdletBinding()]
param(
    [string]$Role,
    [string]$Task,
    [switch]$List,
    [switch]$Run,
    [switch]$UseFallback,
    [switch]$AllowGpt,
    [switch]$AllowEdits,
    [string[]]$Paths = @()
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
# Script-scoped override: preserve Unicode task text over native stdin on Windows PowerShell.
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$root = Split-Path -Parent $PSScriptRoot
$config = [System.IO.File]::ReadAllText((Join-Path $root 'docs\team-models.json')) | ConvertFrom-Json

if ($config.version -ne 1) { throw 'Unsupported team mapping version.' }
if ($List) {
    if ($Run) { throw '-List cannot be combined with -Run.' }
    @($config.roles.PSObject.Properties | ForEach-Object {
        $model = $config.models.PSObject.Properties[$_.Value.primary].Value
        [pscustomobject]@{ role = $_.Name; provider = $model.provider; model = $model.model; fallback = $_.Value.fallback }
    }) | ConvertTo-Json -Depth 4
    return
}

$roleProperty = $config.roles.PSObject.Properties[$Role]
if (-not $roleProperty) { throw 'Unknown or missing role. Use -List.' }
if ([string]::IsNullOrWhiteSpace($Task)) { throw 'A nonempty -Task is required.' }
$roleConfig = $roleProperty.Value
$modelKey = if ($UseFallback) { $roleConfig.fallback } else { $roleConfig.primary }
if (-not $modelKey) { throw 'No fallback is configured for this role.' }
$modelProperty = $config.models.PSObject.Properties[$modelKey]
if (-not $modelProperty) { throw 'Model reference is not present in mapping.' }
$model = $modelProperty.Value
if (-not $model.pi_catalog -or $model.access -like 'blocked*') { throw 'Selected model is not ready in the mapping.' }
if ($model.kind -ne 'chat') { throw 'This dispatcher only supports chat workers.' }

$tools = 'read,grep,find,ls'
if ($AllowEdits) {
    if ($Role -notin @($config.runtime.editable_roles)) { throw 'This role is read-only.' }
    if ($Paths.Count -eq 0) { throw '-AllowEdits requires explicit project-relative -Paths.' }
    foreach ($path in $Paths) {
        if ([string]::IsNullOrWhiteSpace($path) -or [System.IO.Path]::IsPathRooted($path) -or $path -match '(^|[\\/])\.\.([\\/]|$)' -or $path -match '(^|[\\/])\.env[^\\/]*($|[\\/])') {
            throw 'Edit paths must be project-relative, without traversal or .env files.'
        }
    }
    $tools = 'read,grep,find,ls,edit,write,powershell'
}

$skillProperty = $config.runtime.skills.PSObject.Properties[$Role]
$skillNames = if ($skillProperty) { @($skillProperty.Value) } else { @() }
$skillPaths = @()
foreach ($name in $skillNames) {
    if ($name -notmatch '^[a-z0-9-]+$') { throw 'Invalid skill name in mapping.' }
    $candidates = @(
        (Join-Path $HOME ".pi\agent\skills\$name\SKILL.md"),
        (Join-Path $HOME ".agents\skills\$name\SKILL.md")
    )
    $found = @($candidates | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf })
    if ($found.Count -eq 0) { throw "Required skill not installed: $name" }
    $skillPaths += $found[0]
}
$instructions = Join-Path $root $config.runtime.instructions
if (-not (Test-Path -LiteralPath $instructions -PathType Leaf)) { throw 'Worker instructions missing.' }

$plan = [ordered]@{
    role = $Role
    provider = $model.provider
    model = $model.model
    fallback_selected = [bool]$UseFallback
    mode = $(if ($AllowEdits) { 'edit' } else { 'read_only' })
    tools = $tools
    paths = @($Paths)
    skills = @($skillNames)
    working_directory = $root
    gpt_requires_explicit_flag = ($model.provider -eq 'openai-codex')
    executes_inference = [bool]$Run
}
if (-not $Run) { $plan | ConvertTo-Json -Depth 5; return }
if ($model.provider -eq 'openai-codex' -and -not $AllowGpt) { throw 'GPT worker requires explicit -AllowGpt; no automatic paid fallback.' }
$pi = Get-Command pi -ErrorAction Stop

Push-Location -LiteralPath $root
try {
    # Keep provider extensions loaded: they register the CMC models.
    $catalogLines = @(& $pi.Source --no-mcp --offline --list-models $model.model 2>&1)
    if ($LASTEXITCODE -ne 0) { throw 'Pi model catalog preflight failed.' }
    $catalogPattern = '^' + [regex]::Escape($model.provider) + '\s+' + [regex]::Escape($model.model) + '\s'
    if (-not @($catalogLines | Where-Object { [string]$_ -match $catalogPattern }).Count) { throw 'Exact provider/model absent from Pi catalog. No fallback started.' }

    $modeText = if ($AllowEdits) { 'EDIT permitted only for these paths: ' + ($Paths -join ', ') } else { 'READ-ONLY. Do not modify anything or run commands.' }
    $prompt = "Role: $Role`nScope: $($roleConfig.scope)`nMode: $modeText`nSkills to read completely: $($skillPaths -join ', ')`nTask (within the preceding constraints):`n$Task"
    $piArgs = @('--no-mcp', '--no-session', '--no-skills', '--no-prompt-templates', '--offline', '--provider', $model.provider, '--model', $model.model, '--tools', $tools, '--append-system-prompt', $instructions)
    foreach ($skill in $skillPaths) { $piArgs += @('--skill', $skill) }
    # Pass multiline tasks on stdin: Windows .cmd argument forwarding can truncate them.
    $piArgs += @('--mode', 'json', '--print')
    $messages = [System.Collections.Generic.List[object]]::new()
    $toolResults = [System.Collections.Generic.List[object]]::new()
    $settled = $false
    $aborted = $false
    $taskDelivered = $false
    $expectedInput = $prompt.Replace("`r`n", "`n")
    $prompt | & $pi.Source @piArgs 2>&1 | ForEach-Object {
        $event = $null
        try { $event = [string]$_ | ConvertFrom-Json -ErrorAction Stop } catch { }
        if ($null -ne $event) {
            if ($event.type -eq 'message_end' -and $event.message.role -eq 'assistant') { $messages.Add($event.message) }
            if ($event.type -eq 'message_end' -and $event.message.role -eq 'user') {
                $userText = if ($event.message.content -is [string]) { $event.message.content } else { @($event.message.content | Where-Object type -eq 'text' | ForEach-Object text) -join '' }
                if ($userText.Replace("`r`n", "`n").IndexOf($expectedInput, [System.StringComparison]::Ordinal) -ge 0) { $taskDelivered = $true }
            }
            if ($event.type -eq 'tool_execution_end') {
                $toolResults.Add([pscustomobject]@{ tool = $event.toolName; is_error = [bool]$event.isError })
            }
            if ($event.type -eq 'agent_settled') { $settled = $true; $aborted = [bool]$event.aborted }
        }
    }
    $processExit = $LASTEXITCODE
    $last = if ($messages.Count) { $messages[$messages.Count - 1] } else { $null }
    $modelMatches = $messages.Count -gt 0 -and @($messages | Where-Object { $_.model -ne $model.model -or $_.provider -ne $model.provider }).Count -eq 0
    $ok = $processExit -eq 0 -and $null -ne $last -and $settled -and -not $aborted -and $modelMatches -and $taskDelivered
    if ($last -and $last.stopReason -ne 'stop') { $ok = $false }
    $text = if ($last) { @($last.content | Where-Object type -eq 'text' | ForEach-Object text) -join '' } else { '' }
    [ordered]@{
        status = $(if ($ok) { 'COMPLETED' } else { 'FAILED' })
        finished_at = (Get-Date -Format 'yyyy-MM-ddTHH:mm:sszzz')
        plan = $plan
        actual_model = $(if ($last) { $last.model } else { $null })
        actual_provider = $(if ($last) { $last.provider } else { $null })
        task_delivered = $taskDelivered
        process_exit = $processExit
        stop_reason = $(if ($last) { $last.stopReason } else { $null })
        settled = $settled
        aborted = $aborted
        tools = @($toolResults.ToArray())
        result = $text
        note = 'COMPLETED means the agent run ended normally, not that task acceptance/review passed. No automatic fallback or script retry. Pi internal retries may occur. No raw provider diagnostics are persisted.'
    } | ConvertTo-Json -Depth 8
    if (-not $ok) { throw 'Worker failed or model identity mismatched. No automatic fallback started; inspect the structured result.' }
} finally {
    Pop-Location
}
