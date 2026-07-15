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
    tag_name = end_tag
    for i in range(start_idx, len(lines)):
        if f'<{tag_name}' in lines[i]:
            open_tags += lines[i].count(f'<{tag_name}')
        if f'</{tag_name}>' in lines[i]:
            open_tags -= lines[i].count(f'</{tag_name}>')
        if open_tags == 0:
            end_idx = i
            break
            
    return lines[start_idx:end_idx+1], start_idx, end_idx

preview_block, p_start, p_end = get_block('id="preview-area"', 'section')
timeline_block, t_start, t_end = get_block('id="timeline-section"', 'section')

# Now we need to remove them from their current positions
# Watch out for indices shifting
to_remove = []
to_remove.extend(range(p_start, p_end + 1))
to_remove.extend(range(t_start, t_end + 1))

# We also need to insert them in the right places
# Let's rebuild the file
new_lines = []
for i, line in enumerate(lines):
    if i in to_remove:
        continue
    
    # insert preview-area right before <main id="workspace">
    if '<main id="workspace">' in line:
        new_lines.extend(preview_block)
        new_lines.append(line)
        continue
        
    # insert timeline right before <div id="panel-right-wrapper">
    if '<div id="panel-right-wrapper">' in line:
        new_lines.extend(timeline_block)
        new_lines.append(line)
        continue
        
    new_lines.append(line)

with open('index.html', 'w', encoding='utf-8') as f:
    f.writelines(new_lines)

print("Restructured index.html")
