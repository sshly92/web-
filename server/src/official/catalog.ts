import type { Difficulty, Scene } from '../domain.ts';
import frontend from './frontend.ts';
import java from './java.ts';
import python from './python.ts';
import testing from './testing.ts';
import data from './data.ts';
import architecture from './architecture.ts';
import hr from './hr.ts';
import product from './product.ts';
import graduation from './graduation.ts';
import web from './web.ts';

type Entry = readonly [prompt: string, point1: string, point2: string, point3: string];
type OfficialBank = {
  id: string;
  scene: Scene;
  name: string;
  position: string;
  description: string;
  levels: Record<Difficulty, readonly Entry[]>;
};

// IDs are permanent. A question's number within a level is its stable slot.
export const catalog: readonly OfficialBank[] = [
  {
    id: 'official-01-frontend', scene: 'tech', name: 'Web 前端开发', position: '前端开发工程师',
    description: '从 HTML、CSS 和 JavaScript 到组件设计、浏览器性能与可访问性。', levels: frontend,
  },
  {
    id: 'official-02-java', scene: 'tech', name: 'Java 后端开发', position: 'Java 后端开发工程师',
    description: '结合接口开发，讨论 Java 集合、并发、JVM、Spring 和事务边界。', levels: java,
  },
  {
    id: 'official-03-python', scene: 'tech', name: 'Python 应用开发', position: 'Python 开发工程师',
    description: '从数据结构和文件处理切入，练习异常处理、迭代器、并发与性能诊断。', levels: python,
  },
  {
    id: 'official-04-testing', scene: 'tech', name: '软件测试与质量保障', position: '软件测试工程师',
    description: '为真实业务设计边界用例，排查接口故障，制定自动化回归和发布策略。', levels: testing,
  },
  {
    id: 'official-05-data', scene: 'tech', name: '数据分析与 SQL', position: '数据分析师',
    description: '核对业务指标，用 SQL 分析漏斗和留存，解释数据异常与实验结果。', levels: data,
  },
  {
    id: 'official-06-architecture', scene: 'tech', name: '后端系统设计与数据库', position: '后端开发工程师',
    description: '从索引、事务和缓存出发，讨论并发写入、异步任务与故障恢复。', levels: architecture,
  },
  {
    id: 'official-07-hr', scene: 'hr', name: 'HR 行为面试', position: '',
    description: '用自己的经历说明求职动机、协作方式，以及如何处理分歧和失败。', levels: hr,
  },
  {
    id: 'official-08-product', scene: 'hr', name: '产品与运营情境面试', position: '产品运营',
    description: '面对需求冲突、用户流失和活动效果不佳，练习给出有依据的决策。', levels: product,
  },
  {
    id: 'official-09-graduation', scene: 'defense', name: '毕业设计答辩', position: '毕业设计',
    description: '解释选题依据、研究方法和实验结果，厘清个人贡献与结论的适用范围。', levels: graduation,
  },
  {
    id: 'official-10-web', scene: 'defense', name: 'Web 项目工程答辩', position: 'Web 课程项目',
    description: '沿一条真实请求讲清前后端分工、数据一致性、权限、测试与上线验证。', levels: web,
  },
];
