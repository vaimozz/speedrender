import sys

with open('css/style.css', 'r', encoding='utf-8') as f:
    css = f.read()

# 1. body
css = css.replace(
'''html, body {
  width: 100%; height: 100vh;
  overflow: hidden;
  display: flex;
  flex-direction: column;''',
'''html, body {
  width: 100%; height: 100vh;
  overflow: hidden;'''
)

# 2. preview-area
import re
css = re.sub(r'#preview-area \{[^}]+\}', '''#preview-area {
  flex: 1;
  display: flex;
  flex-direction: column;
  background: #000;
  position: relative;
  overflow: hidden;
}''', css)

# 3. workspace
css = re.sub(r'#workspace \{[^}]+\}', '''#workspace {
  display: flex;
  height: calc(100vh - var(--header-h) - var(--timeline-h));
  overflow: hidden;
  background: var(--c-bg);
}''', css)

# 4. timeline-section
css = re.sub(r'#timeline-section \{[^}]+\}', '''#timeline-section {
  height: var(--timeline-h);
  background: var(--c-surface);
  border-top: 1px solid var(--c-border);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}''', css)


with open('css/style.css', 'w', encoding='utf-8') as f:
    f.write(css)

print("Reverted CSS")
