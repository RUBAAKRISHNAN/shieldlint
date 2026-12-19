export const remove = async (req, res) => {
  await Post.findOneAndDelete({ _id: req.params.postId });
  res.status(204).end();
};
