"""옵시디언 볼트 위치와 공부·계획 폴더 기본 경로, 노트 → obsidian:// 정보.

볼트는 `.obsidian` 폴더가 있는 가장 가까운 상위 폴더다. 공부 아카이브와 계획 폴더는 볼트 안의
`공부/study-archive`, `계획/위클리먼슬리계획`(옛 위치 `위클리먼슬리계획` 도 찾는다) 을 기본으로 쓰고, serve.py 의 --study-dir / --plan-dir 로 바꿀 수 있다.
"""
from pathlib import Path

import parse

VAULT_NAME = None  # serve.py --vault-name 으로 덮어쓴다. 기본은 볼트 폴더 이름


def vault_root(start: Path):
    for d in [start, *start.parents]:
        if (d / ".obsidian").is_dir():
            return d
    return None


def default_dir(*parts: str):
    v = vault_root(parse.ROOT)
    return (v.joinpath(*parts)) if v else None


def find_dir(*candidates):
    """볼트 안의 폴더 후보(각각 경로 조각 튜플)를 앞에서부터 보고, 실제로 있는 첫 폴더를 돌려준다.
    아무것도 없으면 첫 후보(새로 만들 위치)를 돌려준다. 볼트를 못 찾으면 None."""
    v = vault_root(parse.ROOT)
    if not v:
        return None
    paths = [v.joinpath(*c) for c in candidates]
    for d in paths:
        if d.is_dir():
            return d
    return paths[0]


def note_ref(path: Path):
    """클라이언트가 obsidian://open 링크를 만들 재료. 볼트 밖이면 None."""
    v = vault_root(path)
    if not v:
        return None
    rel = path.resolve().relative_to(v.resolve()).as_posix()
    return {"vault": VAULT_NAME or parse.VAULT_NAME or v.name, "file": rel[:-3] if rel.endswith(".md") else rel}
