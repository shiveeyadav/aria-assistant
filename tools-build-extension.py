# Packs ./extension into public/aria-chrome.zip (run after changing the extension).
import zipfile, os
root = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'extension')
out = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'public', 'aria-chrome.zip')
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
    for f in sorted(os.listdir(root)):
        z.write(os.path.join(root, f), os.path.join('aria-chrome', f))
print('wrote', out)
