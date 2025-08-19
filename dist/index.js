#!/usr/bin/env node
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema, } from "@modelcontextprotocol/sdk/types.js";
import * as fs from 'fs/promises';
import * as path from 'path';
// 安全路径检查
function isPathSafe(targetPath, basePath = process.cwd()) {
    const resolvedTarget = path.resolve(targetPath);
    const resolvedBase = path.resolve(basePath);
    return resolvedTarget.startsWith(resolvedBase);
}
// 格式化文件大小
function formatFileSize(bytes) {
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let size = bytes;
    let unitIndex = 0;
    while (size >= 1024 && unitIndex < units.length - 1) {
        size /= 1024;
        unitIndex++;
    }
    return `${size.toFixed(2)} ${units[unitIndex]}`;
}
// 格式化文件信息
function formatFileInfo(filePath, stats) {
    return {
        name: path.basename(filePath),
        path: filePath,
        type: stats.isDirectory() ? 'directory' : 'file',
        size: stats.isFile() ? formatFileSize(stats.size) : null,
        sizeBytes: stats.isFile() ? stats.size : null,
        modified: stats.mtime.toISOString(),
        created: stats.birthtime.toISOString(),
        permissions: stats.mode.toString(8),
        isReadable: !!(stats.mode & parseInt('444', 8)),
        isWritable: !!(stats.mode & parseInt('222', 8)),
        isExecutable: !!(stats.mode & parseInt('111', 8))
    };
}
// 定义工具
const tools = [
    {
        name: "list_directory",
        description: "列出指定目录下的文件和子目录",
        inputSchema: {
            type: "object",
            properties: {
                path: {
                    type: "string",
                    description: "要列出的目录路径，默认为当前目录",
                    default: "."
                },
                showHidden: {
                    type: "boolean",
                    description: "是否显示隐藏文件（以.开头的文件）",
                    default: false
                },
                recursive: {
                    type: "boolean",
                    description: "是否递归列出子目录",
                    default: false
                },
                maxDepth: {
                    type: "number",
                    description: "递归的最大深度",
                    default: 3
                }
            },
            required: []
        }
    },
    {
        name: "get_file_info",
        description: "获取指定文件或目录的详细信息",
        inputSchema: {
            type: "object",
            properties: {
                path: {
                    type: "string",
                    description: "文件或目录的路径"
                }
            },
            required: ["path"]
        }
    },
    {
        name: "read_file",
        description: "读取文本文件的内容",
        inputSchema: {
            type: "object",
            properties: {
                path: {
                    type: "string",
                    description: "要读取的文件路径"
                },
                encoding: {
                    type: "string",
                    description: "文件编码",
                    default: "utf8",
                    enum: ["utf8", "ascii", "base64", "hex"]
                },
                maxSize: {
                    type: "number",
                    description: "最大读取字节数",
                    default: 1048576
                }
            },
            required: ["path"]
        }
    },
    {
        name: "search_files",
        description: "在指定目录中搜索文件",
        inputSchema: {
            type: "object",
            properties: {
                directory: {
                    type: "string",
                    description: "搜索的目录路径",
                    default: "."
                },
                pattern: {
                    type: "string",
                    description: "文件名匹配模式（支持通配符 * 和 ?）"
                },
                extension: {
                    type: "string",
                    description: "文件扩展名过滤（如 .js, .txt）"
                },
                recursive: {
                    type: "boolean",
                    description: "是否递归搜索子目录",
                    default: true
                },
                maxResults: {
                    type: "number",
                    description: "最大返回结果数",
                    default: 50
                }
            },
            required: ["pattern"]
        }
    },
    {
        name: "find_large_files",
        description: "查找大文件",
        inputSchema: {
            type: "object",
            properties: {
                directory: {
                    type: "string",
                    description: "搜索的目录路径",
                    default: "."
                },
                minSize: {
                    type: "number",
                    description: "最小文件大小（字节）",
                    default: 10485760
                },
                maxResults: {
                    type: "number",
                    description: "最大返回结果数",
                    default: 20
                }
            },
            required: []
        }
    }
];
// 创建服务器
const server = new Server({
    name: "filesystem-mcp-server",
    version: "0.0.1",
}, {
    capabilities: {
        tools: {},
    },
});
// 处理工具列表请求
server.setRequestHandler(ListToolsRequestSchema, async () => {
    return { tools };
});
// 递归列出目录
async function listDirectoryRecursive(dirPath, showHidden, currentDepth, maxDepth) {
    if (currentDepth >= maxDepth)
        return [];
    const items = [];
    const entries = await fs.readdir(dirPath);
    for (const entry of entries) {
        if (!showHidden && entry.startsWith('.'))
            continue;
        const fullPath = path.join(dirPath, entry);
        if (!isPathSafe(fullPath))
            continue;
        try {
            const stats = await fs.stat(fullPath);
            const fileInfo = formatFileInfo(fullPath, stats);
            items.push(fileInfo);
            if (stats.isDirectory()) {
                const subItems = await listDirectoryRecursive(fullPath, showHidden, currentDepth + 1, maxDepth);
                items.push(...subItems);
            }
        }
        catch (error) {
            // 忽略无法访问的文件
        }
    }
    return items;
}
// 搜索文件
async function searchFiles(directory, pattern, extension, recursive = true, maxResults = 50) {
    const results = [];
    const regex = new RegExp(pattern.replace(/\*/g, '.*').replace(/\?/g, '.'), 'i');
    async function search(dir, depth = 0) {
        if (results.length >= maxResults || depth > 10)
            return;
        try {
            const entries = await fs.readdir(dir);
            for (const entry of entries) {
                if (results.length >= maxResults)
                    break;
                const fullPath = path.join(dir, entry);
                if (!isPathSafe(fullPath))
                    continue;
                try {
                    const stats = await fs.stat(fullPath);
                    if (stats.isFile()) {
                        const matchesPattern = regex.test(entry);
                        const matchesExtension = !extension || entry.endsWith(extension);
                        if (matchesPattern && matchesExtension) {
                            results.push(formatFileInfo(fullPath, stats));
                        }
                    }
                    else if (stats.isDirectory() && recursive) {
                        await search(fullPath, depth + 1);
                    }
                }
                catch (error) {
                    // 忽略无法访问的文件
                }
            }
        }
        catch (error) {
            // 忽略无法访问的目录
        }
    }
    await search(directory);
    return results;
}
// 查找大文件
async function findLargeFiles(directory, minSize, maxResults) {
    const largeFiles = [];
    async function search(dir, depth = 0) {
        if (largeFiles.length >= maxResults || depth > 10)
            return;
        try {
            const entries = await fs.readdir(dir);
            for (const entry of entries) {
                if (largeFiles.length >= maxResults)
                    break;
                const fullPath = path.join(dir, entry);
                if (!isPathSafe(fullPath))
                    continue;
                try {
                    const stats = await fs.stat(fullPath);
                    if (stats.isFile() && stats.size >= minSize) {
                        largeFiles.push(formatFileInfo(fullPath, stats));
                    }
                    else if (stats.isDirectory()) {
                        await search(fullPath, depth + 1);
                    }
                }
                catch (error) {
                    // 忽略无法访问的文件
                }
            }
        }
        catch (error) {
            // 忽略无法访问的目录
        }
    }
    await search(directory);
    // 按文件大小排序
    largeFiles.sort((a, b) => (b.sizeBytes || 0) - (a.sizeBytes || 0));
    return largeFiles;
}
// 处理工具调用请求
server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;
    try {
        // 确保 args 存在
        if (!args) {
            throw new Error("缺少参数");
        }
        switch (name) {
            case "list_directory": {
                const dirPath = args.path || ".";
                const showHidden = args.showHidden || false;
                const recursive = args.recursive || false;
                const maxDepth = args.maxDepth || 3;
                if (!isPathSafe(dirPath)) {
                    throw new Error("路径不安全");
                }
                let items;
                if (recursive) {
                    items = await listDirectoryRecursive(dirPath, showHidden, 0, maxDepth);
                }
                else {
                    const entries = await fs.readdir(dirPath);
                    items = [];
                    for (const entry of entries) {
                        if (!showHidden && entry.startsWith('.'))
                            continue;
                        const fullPath = path.join(dirPath, entry);
                        if (!isPathSafe(fullPath))
                            continue;
                        try {
                            const stats = await fs.stat(fullPath);
                            items.push(formatFileInfo(fullPath, stats));
                        }
                        catch (error) {
                            // 忽略无法访问的文件
                        }
                    }
                }
                return {
                    content: [{
                            type: "text",
                            text: `目录 "${dirPath}" 的内容：\n\n${JSON.stringify(items, null, 2)}`
                        }]
                };
            }
            case "get_file_info": {
                const filePath = args.path;
                if (!filePath) {
                    throw new Error("缺少文件路径参数");
                }
                if (!isPathSafe(filePath)) {
                    throw new Error("路径不安全");
                }
                const stats = await fs.stat(filePath);
                const fileInfo = formatFileInfo(filePath, stats);
                return {
                    content: [{
                            type: "text",
                            text: `文件信息：\n\n${JSON.stringify(fileInfo, null, 2)}`
                        }]
                };
            }
            case "read_file": {
                const filePath = args.path;
                const encoding = args.encoding || "utf8";
                const maxSize = args.maxSize || 1048576; // 1MB
                if (!filePath) {
                    throw new Error("缺少文件路径参数");
                }
                if (!isPathSafe(filePath)) {
                    throw new Error("路径不安全");
                }
                const stats = await fs.stat(filePath);
                if (!stats.isFile()) {
                    throw new Error("指定路径不是文件");
                }
                if (stats.size > maxSize) {
                    throw new Error(`文件太大（${formatFileSize(stats.size)}），超过限制（${formatFileSize(maxSize)}）`);
                }
                const content = await fs.readFile(filePath, encoding);
                return {
                    content: [{
                            type: "text",
                            text: `文件内容 (${filePath})：\n\n${content}`
                        }]
                };
            }
            case "search_files": {
                const directory = args.directory || ".";
                const pattern = args.pattern;
                const extension = args.extension;
                const recursive = args.recursive !== false;
                const maxResults = args.maxResults || 50;
                if (!pattern) {
                    throw new Error("缺少搜索模式参数");
                }
                if (!isPathSafe(directory)) {
                    throw new Error("路径不安全");
                }
                const results = await searchFiles(directory, pattern, extension, recursive, maxResults);
                return {
                    content: [{
                            type: "text",
                            text: `搜索结果（模式: "${pattern}"）：\n\n${JSON.stringify(results, null, 2)}`
                        }]
                };
            }
            case "find_large_files": {
                const directory = args.directory || ".";
                const minSize = args.minSize || 10485760; // 10MB
                const maxResults = args.maxResults || 20;
                if (!isPathSafe(directory)) {
                    throw new Error("路径不安全");
                }
                const largeFiles = await findLargeFiles(directory, minSize, maxResults);
                return {
                    content: [{
                            type: "text",
                            text: `大文件列表（>= ${formatFileSize(minSize)}）：\n\n${JSON.stringify(largeFiles, null, 2)}`
                        }]
                };
            }
            default:
                throw new Error(`未知工具: ${name}`);
        }
    }
    catch (error) {
        return {
            content: [{
                    type: "text",
                    text: `错误: ${error.message}`
                }],
            isError: true
        };
    }
});
// 启动服务器
async function main() {
    const transport = new StdioServerTransport();
    await server.connect(transport);
    console.error("文件系统 MCP 服务器已启动");
}
main().catch((error) => {
    console.error("服务器启动失败:", error);
    process.exit(1);
});
