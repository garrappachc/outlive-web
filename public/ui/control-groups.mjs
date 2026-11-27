// 0x429560 scans all ten groups and fills each vacated slot with its last member.
export function removeGroupMember(groups, id) {
  for (const members of groups.values()) {
    const index = members.indexOf(id);
    if (index === -1) continue;
    const last = members.pop();
    if (index < members.length) members[index] = last;
  }
}
