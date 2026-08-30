'use strict';

/* Supabase 연동 — 인증(이메일+비밀번호)과 점수 기록.
   게임 로직과 분리해 두고, 이 파일이 실패해도 게임은 그대로 돌아가게 한다. */

const SUPABASE_URL = 'https://mzifxjfeykzbvflsmrmu.supabase.co';

// 공개(publishable) 키. 브라우저에 노출되는 게 정상이며, 데이터는 이 키가 아니라
// DB의 RLS 정책이 지킨다. service_role(secret) 키는 절대 여기 넣지 않는다.
const SUPABASE_KEY = 'sb_publishable_EmjSWxbBNPqgRdPEZEm_lw_sDS6oisZ';

// 버전을 정확히 고정한다. @2 처럼 범위로 두면 어느 날 동작이 바뀔 수 있다.
const CLIENT_MODULE = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.112.4/+esm';

let client = null;

/** 로그인 기능을 쓸 수 있는 상태인지 */
export function isReady() {
  return client !== null;
}

/**
 * Supabase 클라이언트를 준비한다.
 * CDN에서 라이브러리를 받아오므로 **정적 import를 쓰지 않는다.** 정적 import는 실패하면
 * 이 모듈을 불러온 쪽까지 통째로 죽어서 게임이 멈춘다. 동적 import + try/catch로
 * 감싸 두면 CDN이 막혀도 로그인만 비활성화되고 게임은 그대로 돌아간다.
 *
 * @param {(user: object|null) => void} onChange 로그인 상태가 바뀔 때마다 호출된다
 * @returns {Promise<boolean>} 사용 가능하면 true
 */
export async function initAuth(onChange) {
  try {
    const { createClient } = await import(CLIENT_MODULE);
    client = createClient(SUPABASE_URL, SUPABASE_KEY);
  } catch (error) {
    console.warn('[supabase] 라이브러리를 불러오지 못했습니다. 로그인 없이 진행합니다.', error);
    return false;
  }

  // 페이지를 새로 열어도 이전 세션이 살아 있으면 복구된다
  const { data } = await client.auth.getSession();
  onChange(data.session ? data.session.user : null);

  client.auth.onAuthStateChange((_event, session) => {
    onChange(session ? session.user : null);
  });

  return true;
}

export async function signUp(email, password) {
  const { data, error } = await client.auth.signUp({ email, password });
  if (error) throw error;

  // Confirm email이 켜져 있으면 세션 없이 사용자만 돌아온다.
  // 지금 프로젝트 설정은 꺼져 있어 바로 로그인되지만, 켜질 경우를 대비해 구분해 둔다.
  return { needsEmailConfirm: !data.session };
}

export async function signIn(email, password) {
  const { error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw error;
}

export async function signOut() {
  const { error } = await client.auth.signOut();
  if (error) throw error;
}

/**
 * 한 판의 결과를 기록한다.
 * user_id를 직접 넣어야 insert 정책(auth.uid() = user_id)을 통과한다.
 */
export async function saveScore({ score, lines, level }) {
  const { data } = await client.auth.getUser();
  if (!data.user) throw new Error('로그인이 필요합니다.');

  const { error } = await client
    .from('scores')
    .insert({ user_id: data.user.id, score, lines, level });

  if (error) throw error;
}

/**
 * 로그인한 사용자의 최고 점수. 기록이 없으면 null.
 * RLS가 본인 행으로 범위를 좁혀 주므로 where 절이 따로 필요 없다.
 */
export async function fetchBestScore() {
  const { data, error } = await client
    .from('scores')
    .select('score')
    .order('score', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw error;
  return data ? data.score : null;
}

/** 화면에 보여 줄 이름. 닉네임 기능이 없으므로 이메일 앞부분을 쓴다. */
export function displayName(user) {
  return user && user.email ? user.email.split('@')[0] : '';
}
