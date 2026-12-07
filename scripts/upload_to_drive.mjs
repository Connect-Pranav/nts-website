import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';

const PARENT_FOLDER_ID = '1gGDO_CkexwlrX1IgkRCQzhvHIydKjDtj';
const STAGING_DIR = 'C:\\Users\\User\\.gemini\\antigravity\\scratch\\drive_staging\\YT_Shorts';

function runGdrive(cmd) {
  console.log(`> gdrive ${cmd}`);
  const out = execSync(`gdrive ${cmd}`, { encoding: 'utf-8' });
  console.log(out.trim());
  return out.trim();
}

console.log('--- Step 1: Uploading Master Index ---');
const indexPath = path.join(STAGING_DIR, '00_7_DAY_SHORTS_CURRICULUM_INDEX.md');
runGdrive(`mutate upload "${indexPath}" --parent ${PARENT_FOLDER_ID}`);

console.log('--- Step 2: Processing Date Folders ---');
const entries = fs.readdirSync(STAGING_DIR, { withFileTypes: true });
const folders = entries.filter((e) => e.isDirectory()).map((e) => e.name);

for (const folder of folders) {
  console.log(`\n========================================`);
  console.log(`Processing folder: ${folder}`);
  console.log(`========================================`);

  // Create folder in Drive
  const mkdirOut = runGdrive(`mutate mkdir "${folder}" --parent ${PARENT_FOLDER_ID}`);
  const match = mkdirOut.match(/\(ID:\s*([a-zA-Z0-9_-]+)\)/);
  if (!match) {
    console.error(`Failed to extract folder ID for ${folder}`);
    continue;
  }
  const folderId = match[1];
  console.log(`Created Drive Folder ID: ${folderId}`);

  // Upload all files in this subfolder
  const subDirPath = path.join(STAGING_DIR, folder);
  const files = fs.readdirSync(subDirPath);

  for (const file of files) {
    const filePath = path.join(subDirPath, file);
    console.log(`Uploading: ${file}...`);
    runGdrive(`mutate upload "${filePath}" --parent ${folderId}`);
  }
}

console.log('\n--- ALL DATE-WISE YT SHORTS UPLOADED TO GOOGLE DRIVE SUCCESSFULLY! ---');
