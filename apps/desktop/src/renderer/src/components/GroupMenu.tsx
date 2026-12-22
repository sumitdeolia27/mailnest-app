import { Folder, FolderInput, Plus } from 'lucide-react';
import { useId, useRef } from 'react';
import type { GroupSummary } from '../../../shared/api';

interface Props {
  groups: GroupSummary[];
  currentGroupId?: string | null;
  onChoose(group: GroupSummary): void;
  onNew(): void;
}

export function GroupMenu({ groups, currentGroupId = null, onChoose, onNew }: Props) {
  const id = useId();
  const menu = useRef<HTMLDivElement>(null);
  const choose = (action: () => void) => () => { menu.current?.hidePopover(); action(); };

  return (
    <>
      <button className="tool-button" popoverTarget={id}><FolderInput size={17} aria-hidden="true" />Add to group</button>
      <div ref={menu} id={id} popover="auto" className="menu">
        {groups.map((group) => (
          <button key={group.id} disabled={group.id === currentGroupId} onClick={choose(() => onChoose(group))}>
            <Folder size={16} aria-hidden="true" className="folder" />
            <span className="clip">{group.name}</span>
          </button>
        ))}
        <button className="menu-new" onClick={choose(onNew)}><Plus size={17} aria-hidden="true" />New group</button>
      </div>
    </>
  );
}
