$PARENT_FOLDER_ID = "1gGDO_CkexwlrX1IgkRCQzhvHIydKjDtj"
$STAGING_DIR = "C:\Users\User\.gemini\antigravity\scratch\drive_staging\YT_Shorts"

Write-Host "--- Step 1: Uploading Master Index ---"
$indexPath = Join-Path $STAGING_DIR "00_7_DAY_SHORTS_CURRICULUM_INDEX.md"
gdrive mutate upload "$indexPath" --parent $PARENT_FOLDER_ID

Write-Host "--- Step 2: Processing Date Folders ---"
$folders = Get-ChildItem -Path $STAGING_DIR -Directory

foreach ($f in $folders) {
    Write-Host "`n========================================"
    Write-Host "Processing folder: $($f.Name)"
    Write-Host "========================================"

    $mkdirOut = gdrive mutate mkdir "$($f.Name)" --parent $PARENT_FOLDER_ID
    Write-Host $mkdirOut

    if ($mkdirOut -match '\(ID:\s*([a-zA-Z0-9_-]+)\)') {
        $folderId = $matches[1]
        Write-Host "Created Drive Folder ID: $folderId"

        $files = Get-ChildItem -Path $f.FullName -File
        foreach ($file in $files) {
            Write-Host "Uploading: $($file.Name)..."
            gdrive mutate upload "$($file.FullName)" --parent $folderId
        }
    } else {
        Write-Error "Failed to parse folder ID for $($f.Name)"
    }
}

Write-Host "`n--- ALL DATE-WISE YT SHORTS UPLOADED TO GOOGLE DRIVE SUCCESSFULLY! ---"
