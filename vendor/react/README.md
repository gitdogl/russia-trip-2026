# React浏览器运行文件

固定版本：React 19.3.1、ReactDOM 19.3.1，使用MIT许可证，原许可证随文件保留。

运行文件来自esm.sh对对应npm包生成的浏览器生产模块：

- react@19.3.1?bundle&target=es2022
- react-dom@19.3.1/client?bundle&external=react,react-dom&target=es2022
- react-dom@19.3.1?bundle&external=react&target=es2022

三个运行文件均随GitHub Pages发布。index.html 的导入映射将 react 和 react-dom 指向本目录，运行时不访问esm.sh或unpkg。ReactDOM客户端与flushSync使用同一个ReactDOM模块，避免重复实例。

versions.json 记录版本、文件大小、SHA-256和外部模块名称。react-LICENSE.txt 与 react-dom-LICENSE.txt 分别保留上游许可证。

本项目使用浏览器模块和React.createElement，不需要JSX编译。升级时需同时更新三份运行文件、许可证和校验记录，并验证行内编辑、勾选、备份及发布流程。
