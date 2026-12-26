# Knowledge Space v4 · Phase 5C — optional OneNote read-only connector.
# Fixed local script; read-only COM calls only: GetHierarchy / GetPageContent / NavigateTo.
# No content is ever written, moved, renamed or deleted in OneNote.
# Output: a single JSON object on stdout. Exit code 0 for handled results.
param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('status', 'hierarchy', 'page', 'open')]
  [string]$Action,
  [string]$PageId = '',
  [int]$MaxNotebooks = 200,
  [int]$MaxSections = 1000,
  [int]$MaxPages = 2000,
  [int]$MaxHtmlChars = 1500000
)

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }

function Emit-Json($obj) {
  $json = $obj | ConvertTo-Json -Depth 12 -Compress
  [Console]::Out.WriteLine($json)
}

function Emit-Failure([string]$reason, [string]$message, [bool]$available) {
  Emit-Json ([ordered]@{
      ok = $false
      available = $available
      reason = $reason
      message = $message
    })
}

function Get-SafePageId {
  if ([string]::IsNullOrWhiteSpace($PageId)) {
    $PageId = [string]$env:V4_ONENOTE_PAGE_ID
  }
  if ($PageId -notmatch '^[A-Za-z0-9_{}\-=+!]{1,400}$') {
    return ''
  }
  return $PageId
}

function Parse-HierarchyXml([string]$xmlText) {
  $settings = New-Object System.Xml.XmlReaderSettings
  $settings.DtdProcessing = [System.Xml.DtdProcessing]::Prohibit
  $settings.XmlResolver = $null
  $stringReader = New-Object System.IO.StringReader($xmlText)
  $reader = [System.Xml.XmlReader]::Create($stringReader, $settings)
  $doc = New-Object System.Xml.XmlDocument
  $doc.XmlResolver = $null
  try {
    $doc.Load($reader)
  } finally {
    try { $reader.Close() } catch { }
  }
  $nsMgr = New-Object System.Xml.XmlNamespaceManager($doc.NameTable)
  $nsMgr.AddNamespace('one', 'http://schemas.microsoft.com/office/onenote/2013/onenote')

  $notebooks = @()
  $pageCount = 0
  $sectionCount = 0
  $truncated = $false
  $recycle = 0

  $notebookNodes = $doc.SelectNodes('/one:Notebooks/one:Notebook', $nsMgr)
  foreach ($nbNode in $notebookNodes) {
    if ($notebooks.Count -ge $MaxNotebooks) { $truncated = $true; break }
    if ($nbNode.GetAttribute('isRecycleBin') -eq 'true') { $recycle += 1; continue }
    $nb = [ordered]@{
      id = [string]$nbNode.GetAttribute('ID')
      name = [string]$nbNode.GetAttribute('name')
      sections = @()
    }
    $sectionNodes = $nbNode.SelectNodes('./one:Section', $nsMgr)
    foreach ($secNode in $sectionNodes) {
      if ($sectionCount -ge $MaxSections) { $truncated = $true; break }
      if ($secNode.GetAttribute('isRecycleBin') -eq 'true') { $recycle += 1; continue }
      $sec = [ordered]@{
        id = [string]$secNode.GetAttribute('ID')
        name = [string]$secNode.GetAttribute('name')
        pages = @()
      }
      $sectionCount += 1
      $pageNodes = $secNode.SelectNodes('./one:Page', $nsMgr)
      foreach ($pgNode in $pageNodes) {
        if ($pageCount -ge $MaxPages) { $truncated = $true; break }
        if ($pgNode.GetAttribute('isRecycleBin') -eq 'true') { $recycle += 1; continue }
        $level = 1
        $lvlRaw = $pgNode.GetAttribute('pageLevel')
        if ($lvlRaw) {
          try { $level = [int]$lvlRaw } catch { $level = 1 }
        }
        $page = [ordered]@{
          id = [string]$pgNode.GetAttribute('ID')
          title = [string]$pgNode.GetAttribute('name')
          pageLevel = $level
        }
        $lm = $pgNode.GetAttribute('lastModifiedTime')
        if ($lm) { $page.lastModified = [string]$lm }
        $sec.pages += $page
        $pageCount += 1
      }
      if ($pageCount -ge $MaxPages) { $truncated = $true }
      $nb.sections += $sec
    }
    $notebooks += $nb
  }
  return [ordered]@{
    notebooks = $notebooks
    pageCount = $pageCount
    truncated = $truncated
    filteredRecycleCount = $recycle
  }
}

if ($Action -eq 'page' -or $Action -eq 'open') {
  $safeId = Get-SafePageId
  if (-not $safeId) {
    Emit-Failure 'invalid-page-id' 'pageId 非法或缺失' $true
    exit 0
  }
  $PageId = $safeId
}

$app = $null
try {
  $app = New-Object -ComObject OneNote.Application
} catch {
  Emit-Failure 'com-unavailable' ('未检测到 OneNote 或 COM 不可用：' + $_.Exception.Message) $false
  exit 0
}

switch ($Action) {
  'status' {
    $ver = ''
    try { $ver = [string]$app.Version } catch { $ver = '' }
    $out = [ordered]@{ ok = $true; available = $true }
    if ($ver) { $out.version = $ver }
    Emit-Json $out
  }
  'hierarchy' {
    try {
      $xmlText = [string]::Empty
      $app.GetHierarchy($null, 4, [ref]$xmlText)
      if ([string]::IsNullOrWhiteSpace($xmlText)) {
        Emit-Failure 'empty-hierarchy' 'OneNote 返回了空目录' $true
        exit 0
      }
      $parsed = Parse-HierarchyXml $xmlText
      $out = [ordered]@{ ok = $true; available = $true }
      foreach ($k in $parsed.Keys) { $out[$k] = $parsed[$k] }
      Emit-Json $out
    } catch {
      Emit-Failure 'hierarchy-failed' ('读取 OneNote 目录失败：' + $_.Exception.Message) $true
    }
  }
  'page' {
    try {
      $pageXml = [string]::Empty
      $app.GetPageContent($PageId, [ref]$pageXml, 2)
      if ($null -eq $pageXml) { $pageXml = '' }
      if ([string]::IsNullOrWhiteSpace($pageXml)) {
        Emit-Failure 'empty-page' 'OneNote 页面内容为空' $true
        exit 0
      }
      # GetPageContent returns OneNote's one: namespace XML (not HTML).
      # Parse it safely (no DTD / external resolver) and normalize to a small
      # escaped HTML envelope understood by the Node sanitizer.
      $doc = New-Object System.Xml.XmlDocument
      $doc.XmlResolver = $null
      $readerSettings = New-Object System.Xml.XmlReaderSettings
      $readerSettings.DtdProcessing = [System.Xml.DtdProcessing]::Prohibit
      $readerSettings.XmlResolver = $null
      $sr = New-Object System.IO.StringReader($pageXml)
      $xr = [System.Xml.XmlReader]::Create($sr, $readerSettings)
      try { $doc.Load($xr) } finally { $xr.Close(); $sr.Close() }
      $nsUri = $doc.DocumentElement.NamespaceURI
      $ns = New-Object System.Xml.XmlNamespaceManager($doc.NameTable)
      $ns.AddNamespace('one', $nsUri)
      $title = [string]$doc.DocumentElement.GetAttribute('name')
      $blocks = New-Object System.Collections.ArrayList
      foreach ($t in $doc.SelectNodes('//one:T[not(ancestor::one:Title)]', $ns)) {
        $v = ([string]$t.InnerText).Trim()
        if ($v.Length -gt 0) { [void]$blocks.Add($v) }
      }
      $imgCount = $doc.SelectNodes('//one:Image', $ns).Count
      $inkCount = $doc.SelectNodes('//one:InkDrawing', $ns).Count
      if ($imgCount -gt 0) { [void]$blocks.Add('[图片 x' + $imgCount + ']') }
      if ($inkCount -gt 0) { [void]$blocks.Add('[手写 x' + $inkCount + ']') }
      $text = ($blocks -join "`n")
      $truncated = $false
      if ($text.Length -gt 30000) { $text = $text.Substring(0, 30000); $truncated = $true }
      $escTitle = [System.Net.WebUtility]::HtmlEncode($title)
      $escText = [System.Net.WebUtility]::HtmlEncode($text)
      $para = ($escText -split "`r?`n") | ForEach-Object { '<p>' + $_ + '</p>' }
      $html = '<html><head><title>' + $escTitle + '</title></head><body>' + ($para -join '') + '</body></html>'
      Emit-Json ([ordered]@{
          ok = $true
          available = $true
          pageId = $PageId
          html = $html
        })
    } catch {
      Emit-Failure 'page-failed' ('读取 OneNote 页面失败：' + $_.Exception.Message) $true
    }
  }
  'open' {
    try {
      $app.NavigateTo($PageId, $null, $false)
      Emit-Json ([ordered]@{
          ok = $true
          available = $true
          opened = $true
          pageId = $PageId
        })
    } catch {
      Emit-Failure 'open-failed' ('无法在 OneNote 中打开页面：' + $_.Exception.Message) $true
    }
  }
}
