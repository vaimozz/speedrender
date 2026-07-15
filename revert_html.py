import sys

with open('index.html', 'r', encoding='utf-8') as f:
    lines = f.readlines()

def get_block(start_id, end_tag):
    start_idx = -1
    for i, line in enumerate(lines):
        if start_id in line:
            start_idx = i
            break
    if start_idx == -1: return [], -1, -1
    end_idx = -1
    open_tags = 0
    for i in range(start_idx, len(lines)):
        if f'<{end_tag}' in lines[i]:
            open_tags += lines[i].count(f'<{end_tag}')
        if f'</{end_tag}>' in lines[i]:
            open_tags -= lines[i].count(f'</{end_tag}>')
        if open_tags == 0:
            end_idx = i
            break
    return lines[start_idx:end_idx+1], start_idx, end_idx

preview_block, p_start, p_end = get_block('id="preview-area"', 'section')
timeline_block, t_start, t_end = get_block('id="timeline-section"', 'section')

to_remove = set(range(p_start, p_end + 1)).union(set(range(t_start, t_end + 1)))

new_lines = []
for i, line in enumerate(lines):
    if i in to_remove: continue
    
    if '<div id="panel-right-wrapper">' in line:
        # Insert preview BEFORE right panel
        new_lines.extend(preview_block)
        new_lines.append(line)
        continue
        
    if '</main>' in line:
        # Insert timeline AFTER main
        new_lines.append(line)
        new_lines.extend(timeline_block)
        continue
        
    new_lines.append(line)

with open('index.html', 'w', encoding='utf-8') as f:
    f.writelines(new_lines)

print("Reverted HTML structure")
