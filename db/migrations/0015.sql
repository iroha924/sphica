-- Copyright (c) 2026 iroha924 and contributors
-- SPDX-License-Identifier: MIT

-- Revision 14 → 15 of generation 2: a repository on Azure DevOps or GitLab.com has one key however its remote is written, and the triggers
-- refuse the usual other forms. After this script, mergeProjects (server/src/merge-projects.ts) gives each project that key and merges the
-- projects that share one, in the same transaction. Both triggers are the same as in the schema at revision 15.

create temp table sphica_migration_note (rule text, item text, action text);

drop trigger project_key_normal_insert;
drop trigger project_key_normal_update;
create trigger project_key_normal_insert before insert on project when new.key glob 'git:*' begin
  select raise(abort, 'the project key is not normalized')
  from (select rest, case when instr(rest, '/') = 0 then rest else substr(rest, 1, instr(rest, '/') - 1) end as host
    from (select substr(new.key, 5) as rest))
  where new.key is not case when lower(host) in ('github.com', 'gitlab.com', 'dev.azure.com') then lower(new.key)
      else 'git:' || lower(host) || substr(rest, length(host) + 1) end
    or lower(host) = 'altssh.gitlab.com'
    or (lower(host) in ('ssh.dev.azure.com', 'vs-ssh.visualstudio.com') and rest glob '*/v3/?*/?*/?*'
      and length(rest) - length(replace(rest, '/', '')) = 4 and rest not glob '*//*' and rest not glob '*/'
      and lower(rest) not glob '*/_full/*' and lower(rest) not glob '*/_optimized/*')
    or (lower(host) glob '?*.visualstudio.com' and lower(host) not glob '*.*.visualstudio.com' and lower(host) <> 'vs-ssh.visualstudio.com'
      and rest not glob '*//*' and rest not glob '*/' and lower(rest) glob '*/_git/?*' and lower(rest) not glob '*/_git/*/*'
      and (length(rest) - length(replace(rest, '/', '')) in (2, 3)
        or (length(rest) - length(replace(rest, '/', '')) = 4 and lower(rest) glob '*/defaultcollection/*/_git/*')));
end;
create trigger project_key_normal_update before update of key on project when new.key glob 'git:*' begin
  select raise(abort, 'the project key is not normalized')
  from (select rest, case when instr(rest, '/') = 0 then rest else substr(rest, 1, instr(rest, '/') - 1) end as host
    from (select substr(new.key, 5) as rest))
  where new.key is not case when lower(host) in ('github.com', 'gitlab.com', 'dev.azure.com') then lower(new.key)
      else 'git:' || lower(host) || substr(rest, length(host) + 1) end
    or lower(host) = 'altssh.gitlab.com'
    or (lower(host) in ('ssh.dev.azure.com', 'vs-ssh.visualstudio.com') and rest glob '*/v3/?*/?*/?*'
      and length(rest) - length(replace(rest, '/', '')) = 4 and rest not glob '*//*' and rest not glob '*/'
      and lower(rest) not glob '*/_full/*' and lower(rest) not glob '*/_optimized/*')
    or (lower(host) glob '?*.visualstudio.com' and lower(host) not glob '*.*.visualstudio.com' and lower(host) <> 'vs-ssh.visualstudio.com'
      and rest not glob '*//*' and rest not glob '*/' and lower(rest) glob '*/_git/?*' and lower(rest) not glob '*/_git/*/*'
      and (length(rest) - length(replace(rest, '/', '')) in (2, 3)
        or (length(rest) - length(replace(rest, '/', '')) = 4 and lower(rest) glob '*/defaultcollection/*/_git/*')));
end;

pragma user_version = 15;
