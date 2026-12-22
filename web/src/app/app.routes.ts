import { Routes } from '@angular/router';
import { authGuard, guestGuard, roleGuard } from './core/guards';

export const routes: Routes = [
  { path: '', title: 'MockMate · 会追问的 AI 模拟面试', loadComponent: () => import('./pages/landing/landing').then((m) => m.LandingPage) },
  { path: 'guide', title: '面试准备指南 · MockMate', loadComponent: () => import('./pages/guide/guide').then((m) => m.GuidePage) },
  { path: 'jobs', title: '岗位专项练习 · MockMate', loadComponent: () => import('./pages/jobs/jobs').then((m) => m.JobsPage) },
  { path: 'practice', title: '限时口述练习 · MockMate', loadComponent: () => import('./pages/practice/practice').then((m) => m.PracticePage) },
  {
    path: 'practice/report/:sessionId/:questionIndex',
    title: '原题口述重练 · MockMate',
    canActivate: [authGuard],
    loadComponent: () => import('./pages/practice/report-practice').then((m) => m.ReportPracticePage),
  },
  {
    path: 'login',
    title: '登录 · MockMate',
    canActivate: [guestGuard],
    data: { mode: 'login' },
    loadComponent: () => import('./pages/auth/auth').then((m) => m.AuthPage),
  },
  {
    path: 'register',
    title: '注册 · MockMate',
    canActivate: [guestGuard],
    data: { mode: 'register' },
    loadComponent: () => import('./pages/auth/auth').then((m) => m.AuthPage),
  },
  {
    path: 'interview/:id',
    title: '面试中 · MockMate',
    canActivate: [authGuard],
    loadComponent: () => import('./pages/interview/interview').then((m) => m.InterviewPage),
  },
  {
    path: 'app',
    canActivate: [authGuard],
    loadComponent: () => import('./layout/shell').then((m) => m.Shell),
    children: [
      { path: '', title: '练习台 · MockMate', loadComponent: () => import('./pages/dashboard/dashboard').then((m) => m.DashboardPage) },
      { path: 'new', title: '新建面试 · MockMate', loadComponent: () => import('./pages/new-interview/new-interview').then((m) => m.NewInterviewPage) },
      { path: 'report/:id', title: '面试报告 · MockMate', loadComponent: () => import('./pages/report/report').then((m) => m.ReportPage) },
      { path: 'camps', title: '训练营 · MockMate', loadComponent: () => import('./pages/camps/camps').then((m) => m.CampsPage) },
      { path: 'materials', title: '材料库 · MockMate', loadComponent: () => import('./pages/materials/materials').then((m) => m.MaterialsPage) },
      { path: 'notes', title: '复盘本 · MockMate', loadComponent: () => import('./pages/notes/notes').then((m) => m.NotesPage) },
      { path: 'camps/:id', title: '训练营 · MockMate', loadComponent: () => import('./pages/camps/camp-detail').then((m) => m.CampDetailPage) },
      {
        path: 'banks',
        title: '题库 · MockMate',
        loadComponent: () => import('./pages/banks/banks').then((m) => m.BanksPage),
      },
      {
        path: 'banks/:id',
        title: '题库详情 · MockMate',
        loadComponent: () => import('./pages/banks/bank-detail').then((m) => m.BankDetailPage),
      },
      {
        path: 'admin',
        title: '管理后台 · MockMate',
        canActivate: [roleGuard('admin')],
        loadComponent: () => import('./pages/admin/admin').then((m) => m.AdminPage),
      },
      { path: 'settings', title: '账号设置 · MockMate', loadComponent: () => import('./pages/settings/settings').then((m) => m.SettingsPage) },
    ],
  },
  { path: '**', title: '页面不存在 · MockMate', loadComponent: () => import('./pages/not-found').then((m) => m.NotFoundPage) },
];
