import type { Request, Response } from "express";

export async function show(req: Request, res: Response) {
  const { user } = req;
  const post = await Post.findByPk(req.params.id);
  if (post.authorId !== user.id) return res.status(404).end();
  res.json(post);
}
