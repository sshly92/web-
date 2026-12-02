import { Routes } from '@angular/router';
import { authGuard, guestGuard } from './core/guards';

export const routes: Routes = [
  { path: '', title: 'MockMate · 会追问的 AI 模拟面试', loadComponent: () => import('./pages/landing/landing').then((m) => m.LandingPage) },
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
    ],
  },
  { path: '**', title: '页面不存在 · MockMate', loadComponent: () => import('./pages/not-found').then((m) => m.NotFoundPage) },
];
